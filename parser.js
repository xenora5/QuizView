/**
 * QuizView - Intelligent PDF MCQ Parser
 * Robust extraction of questions, options, answers, and explanations from PDF text
 */

class MCQParser {
    constructor() {
        // Explicit question prefixes: "Q1.", "Q. 1", "Question 1:", "Que 2)"
        this.explicitQuestionRegex = /^(?:Question|Que|Q)\s*[-.:#]?\s*(\d{1,4})\b\s*(.*)/i;

        // Numbered question headers: "1. ...", "1) ...", "1: ...", "(1) ...", "1 - ..."
        // Avoids matching decimals ("1.5"), ranges ("1-2"), or hyphenated words ("1-based", "2-D").
        this.numberedQuestionRegex = /^(?:(\d{1,4})(?:\.(?!\d)|\)|:)\s*(.*)|(\d{1,4})\s+[-–—]\s+(.*)|\((\d{1,4})\)\s*(.*))/;

        // Option starting indicators: "(A) ...", "[A] ...", "A) ...", "A. ...", "A: ...", "A - ...", "*B) ..."
        // Requires whitespace after '.', '-', ':' to avoid false positives on "e.g.", "b-tree", "C:\path", "a.m.".
        this.optionParenRegex = /^[*✓•\-\s]*[\(\[]([A-F])[\)\]]\s*(.*)/i;
        this.optionDelimRegex = /^[*✓•\-\s]*([A-F])(?:[.)]\s+(.*)|[.)]\s*$|\s*[-–:]\s+(.*))/i;

        // Answer indicators with strict word-boundary after option letter
        this.answerLineRegex = /^[*✓•\s]*(?:(?:Correct\s*)?(?:Ans(?:wer)?|Option|Choice|Key)|Solution)\s*(?:is|should\s+be)?\s*[:=\-–—.]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;!?])/i;
        this.answerInlineRegex = /(?:^|[\s.;,])(?:(?:Correct\s*)?(?:Ans(?:wer)?|Option|Choice|Key)|Solution)\s*(?:is|should\s+be)?\s*[:=\-–—]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;!?])/i;
        this.answerIsRegex = /^(?:The\s+)?(?:Correct\s+)?(?:Ans(?:wer)?|Option|Choice)\s+(?:is|should\s+be)\s+[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;!?])/i;
        this.optionIsCorrectRegex = /(?:Option|Choice)\s*[\(\[]?([A-F])[\)\]]?\s+is\s+(?:the\s+)?correct\b/i;

        // Explanation indicators (require explicit delimiter to avoid stealing prose like "Note that...")
        this.explanationRegex = /^(?:Explanation|Exp|Rationale|Solution|Reason|Note|Why|Justification|Hint|Takeaway|Feedback)\s*[:=\-–—]\s*(.*)/i;
        this.explanationDotRegex = /^(?:Explanation|Exp|Rationale|Why)\s*[.]\s+(.*)/i;

        // Header / footer noise filter patterns (page numbers, repeating doc footers, copyright/source footers)
        this.noiseRegex = /^(?:page\s+\d+(?:\s+of\s+\d+)?|(?!Q(?:uestion)?\s*\d+|\d+[.)]|[A-F][.)]\s)(?!.*[?:]$).{1,80}(?:·|\||—|–|\b(?:unit|chapter|module|practice|mcq|quiz|test|exam|section)\b).*\bpage\s+\d+(?:\s+of\s+\d+)?|\d+\s*(?:\/|\|)\s*\d+|\d+\s*\|\s*page|[-–—]\s*\d+\s*[-–—]|copyright\b.*|all rights reserved\b.*|source\s*:\s*uploaded file\b.*)$/i;
    }

    /**
     * Normalizes common PDF extraction artifacts (ligatures, non-breaking spaces, zero-width chars).
     */
    normalizeText(text) {
        return text
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n')
            .replace(/[\u00A0\u2007\u202F]/g, ' ')
            .replace(/[\u200B-\u200D\uFEFF]/g, '')
            .replace(/\uFB00/g, 'ff')
            .replace(/\uFB01/g, 'fi')
            .replace(/\uFB02/g, 'fl')
            .replace(/\uFB03/g, 'ffi')
            .replace(/\uFB04/g, 'ffl');
    }

    /**
     * Parses raw text extracted from PDF into an array of MCQ objects.
     * @param {string} fullText Raw concatenated text of the PDF
     * @returns {Array<Object>} List of parsed MCQs
     */
    parse(fullText) {
        if (!fullText || typeof fullText !== 'string') return [];

        const normalized = this.normalizeText(fullText);

        // Step 1: Extract Answer Key / Solutions section at the end (if present)
        const keySection = this.extractAnswerKeySection(normalized);
        const answerKeyMap = keySection.answers;
        const explanationKeyMap = keySection.explanations;

        // Step 2: Line-by-line context-aware state machine
        const lines = normalized.split('\n');
        const rawQuestions = [];
        let currentQuestion = null;
        let currentSection = null; // 'question', 'option', 'explanation'
        let currentOptionKey = null;
        let fenced = false;

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const line = rawLine.trim();

            // Fenced code is opaque to question/answer detection, including A) and 1. lines.
            if (currentQuestion && (fenced || line.startsWith('```'))) {
                const value = rawLine;
                if (currentSection === 'option' && currentOptionKey) {
                    const opt = currentQuestion.options.find(o => o.key === currentOptionKey);
                    if (opt) opt.text += '\n' + value;
                } else if (currentSection === 'explanation') {
                    currentQuestion.explanation += '\n' + value;
                } else {
                    currentQuestion.question += '\n' + value;
                }
                if (line.startsWith('```')) fenced = !fenced;
                continue;
            }

            if (!line || this.noiseRegex.test(line)) continue;

            // Stop body parsing if we hit the standalone Answer Key / Solutions section at the end
            if (keySection.startLineIndex !== -1 && i >= keySection.startLineIndex) {
                if (currentQuestion) {
                    rawQuestions.push(currentQuestion);
                    currentQuestion = null;
                }
                break;
            }
            if (this.isAnswerKeyHeader(line) && rawQuestions.length > 0) {
                if (currentQuestion) {
                    rawQuestions.push(currentQuestion);
                    currentQuestion = null;
                }
                break;
            }

            // Check if line starts an Explanation
            const expMatch = line.match(this.explanationRegex) || line.match(this.explanationDotRegex);
            if (expMatch && currentQuestion && (currentQuestion.options.length >= 2 || currentQuestion.correctAnswer)) {
                currentSection = 'explanation';
                currentQuestion.explanation = (expMatch[1] || '').trim();
                fenced = currentQuestion.explanation.startsWith('```');
                continue;
            }

            // Check if line is a standalone Answer line (e.g. "Answer: B", "Ans: (C)", "Option B is correct")
            const ansMatch = this.matchAnswerLine(line, currentQuestion);
            if (ansMatch && currentQuestion) {
                currentQuestion.correctAnswer = ansMatch.letter;
                if (ansMatch.trailingExplanation && !currentQuestion.explanation) {
                    currentQuestion.explanation = ansMatch.trailingExplanation;
                }
                continue;
            }

            // Check if line starts a NEW question (using context-aware boundary checks)
            const qHeader = this.matchQuestionHeader(line);
            const optCandidate = this.matchOptionLine(line);

            if (qHeader && !optCandidate && this.isValidQuestionBoundary(qHeader, currentQuestion, currentSection, rawQuestions)) {
                if (currentQuestion) {
                    rawQuestions.push(currentQuestion);
                }

                currentQuestion = {
                    number: qHeader.number || (rawQuestions.length + 1),
                    question: qHeader.body,
                    options: [],
                    correctAnswer: null,
                    explanation: ''
                };
                currentSection = 'question';
                currentOptionKey = null;

                // Handle single-line "1. What is X? A) Foo B) Bar C) Baz"
                const inlineFromQuestion = this.splitPromptAndInlineOptions(currentQuestion.question);
                if (inlineFromQuestion) {
                    currentQuestion.question = inlineFromQuestion.prompt;
                    inlineFromQuestion.options.forEach(opt => {
                        this.addOptionToQuestion(currentQuestion, opt.key, opt.text);
                        if (opt.isMarkedCorrect) currentQuestion.correctAnswer = opt.key;
                        currentOptionKey = opt.key;
                    });
                    if (inlineFromQuestion.answer) {
                        currentQuestion.correctAnswer = inlineFromQuestion.answer;
                    }
                    currentSection = 'option';
                }
                continue;
            }

            // If we are inside a question, check for options or section continuation
            if (currentQuestion) {
                // Check if line contains multiple options side-by-side
                const inlineMatches = this.parseInlineOptions(line, currentQuestion);
                if (inlineMatches && inlineMatches.length >= 2) {
                    currentSection = 'option';
                    inlineMatches.forEach(opt => {
                        this.addOptionToQuestion(currentQuestion, opt.key, opt.text);
                        if (opt.isMarkedCorrect) {
                            currentQuestion.correctAnswer = opt.key;
                        }
                        currentOptionKey = opt.key;
                    });
                    continue;
                }

                // Check for single option start (e.g., "A) London", "(B) Paris")
                if (optCandidate && this.isValidOptionCandidate(optCandidate, currentQuestion, currentSection)) {
                    currentSection = 'option';
                    const optKey = optCandidate.key;
                    let optText = optCandidate.text;
                    let isMarkedCorrect = optCandidate.isMarkedCorrect;

                    // Check if "Answer: X" is appended to the option line
                    const inlineAns = optText.match(this.answerInlineRegex) || optText.match(this.optionIsCorrectRegex);
                    if (inlineAns) {
                        currentQuestion.correctAnswer = inlineAns[1].toUpperCase();
                        optText = optText.replace(this.answerInlineRegex, '').replace(this.optionIsCorrectRegex, '').trim();
                    }

                    this.addOptionToQuestion(currentQuestion, optKey, optText);
                    if (isMarkedCorrect) {
                        currentQuestion.correctAnswer = optKey;
                    }
                    currentOptionKey = optKey;
                    fenced = optText.startsWith('```');
                    continue;
                }

                // Continuation of current section
                if (currentSection === 'explanation') {
                    currentQuestion.explanation += (currentQuestion.explanation ? '\n' : '') + rawLine;
                } else if (currentSection === 'option' && currentOptionKey) {
                    const inlineAns = this.matchAnswerLine(line, currentQuestion);
                    if (inlineAns) {
                        currentQuestion.correctAnswer = inlineAns.letter;
                        if (inlineAns.trailingExplanation && !currentQuestion.explanation) {
                            currentQuestion.explanation = inlineAns.trailingExplanation;
                        }
                    } else {
                        const opt = currentQuestion.options.find(o => o.key === currentOptionKey);
                        if (opt) {
                            opt.text += (opt.text ? '\n' : '') + rawLine;
                        }
                    }
                } else if (currentSection === 'question') {
                    currentQuestion.question += (currentQuestion.question ? '\n' : '') + rawLine;
                }
            }
        }

        if (currentQuestion) {
            rawQuestions.push(currentQuestion);
        }

        // Step 3: Apply external Answer Key & Explanations map, then finalize every question
        rawQuestions.forEach((q, idx) => {
            const keyNum = q.number || (idx + 1);
            if (!q.correctAnswer && answerKeyMap[keyNum]) {
                q.correctAnswer = answerKeyMap[keyNum];
            }
            if (!q.explanation && explanationKeyMap[keyNum]) {
                q.explanation = explanationKeyMap[keyNum];
            }
            this.finalizeQuestion(q);
        });

        return this.cleanAndValidateMCQs(rawQuestions);
    }

    /**
     * Attempts to match a question header line.
     */
    matchQuestionHeader(line) {
        let match = line.match(this.explicitQuestionRegex);
        if (match) {
            let body = (match[2] || '').replace(/^[.:\-–—)]\s*/, '').trim();
            return {
                explicit: true,
                number: parseInt(match[1], 10),
                body
            };
        }

        match = line.match(this.numberedQuestionRegex);
        if (match) {
            const num = parseInt(match[1] || match[3] || match[5], 10);
            let body = (match[2] !== undefined ? match[2] : (match[4] !== undefined ? match[4] : match[6])) || '';
            body = body.replace(/^[.:\-–—)]\s*/, '').trim();
            if (!Number.isNaN(num) && num >= 1 && num <= 2000) {
                return {
                    explicit: false,
                    number: num,
                    body
                };
            }
        }
        return null;
    }

    /**
     * Context-aware guard preventing numbered sub-statements (e.g. "1. Statement I")
     * inside a question or explanation from falsely splitting the question.
     */
    isValidQuestionBoundary(qHeader, currentQuestion, currentSection, rawQuestions) {
        if (!currentQuestion) return true;
        if (qHeader.explicit) return true;

        // If current question hasn't collected at least 2 options yet:
        if (currentQuestion.options.length < 2) {
            // Sub-statement list inside a question (e.g. Q5 asks "Consider: 1. ... 2. ...")
            if (qHeader.number === 1 && currentQuestion.number > 1) return false;
            if (qHeader.number <= currentQuestion.number && currentQuestion.options.length === 0) return false;
            if (currentQuestion.question.trim().endsWith(':') && currentQuestion.options.length === 0) return false;
            // Inside code-like prompts, numbered labels shouldn't split unless sequential
            if (currentQuestion.options.length === 0 && qHeader.number !== currentQuestion.number + 1) {
                return false;
            }
        }

        // Inside an explanation, numbered steps like "1. First..." should not restart Q1
        if (currentSection === 'explanation' && qHeader.number <= currentQuestion.number) {
            return false;
        }

        return true;
    }

    /**
     * Matches a single option line cleanly.
     */
    matchOptionLine(line) {
        let match = line.match(this.optionParenRegex);
        let key = null;
        let text = '';

        if (match) {
            key = match[1].toUpperCase();
            text = (match[2] || '').trim();
        } else {
            match = line.match(this.optionDelimRegex);
            if (match) {
                key = match[1].toUpperCase();
                text = (match[2] !== undefined ? match[2] : (match[3] !== undefined ? match[3] : '')).trim();
            }
        }

        if (!key) return null;

        let isMarkedCorrect = false;
        const trimmedLine = line.trim();
        if (text.includes('[x]') || text.includes('(correct)') || text.includes('[correct]') || trimmedLine.startsWith('*') || trimmedLine.includes('✓')) {
            isMarkedCorrect = true;
            text = text.replace(/\[x\]|\(correct\)|\[correct\]|✓/gi, '').trim();
        }

        return { key, text, isMarkedCorrect };
    }

    /**
     * Prevents prose lines starting with "C. Elegans" or "D. Knuth" from being
     * misidentified as Option C/D before Option A has even appeared.
     */
    isValidOptionCandidate(candidate, currentQuestion, currentSection) {
        if (currentQuestion.options.length === 0) {
            return candidate.key === 'A';
        }
        // Inside an explanation, don't start new options unless A..F already existed
        if (currentSection === 'explanation') {
            return false;
        }
        return true;
    }

    /**
     * Matches an answer line safely without triggering on prose like "Key difference" or "Option below".
     */
    matchAnswerLine(line, currentQuestion) {
        if (!line) return null;
        const m = line.match(this.answerLineRegex) || line.match(this.answerIsRegex) || line.match(this.optionIsCorrectRegex);
        if (!m) return null;

        // If no options exist yet, require an explicit delimiter like "Answer: B" (not "Option A is correct" in prompt)
        if (currentQuestion && currentQuestion.options.length === 0 && !this.answerLineRegex.test(line)) {
            return null;
        }

        const letter = m[1].toUpperCase();
        const leftover = line
            .replace(this.answerLineRegex, '')
            .replace(this.answerIsRegex, '')
            .replace(this.optionIsCorrectRegex, '')
            .replace(/^[;,\-–—:.\s]+/, '')
            .trim();

        return {
            letter,
            trailingExplanation: leftover.length > 5 ? leftover : ''
        };
    }

    /**
     * Splits a single-line question + inline options (e.g. "1. Capital of France? A) London B) Berlin C) Paris D) Madrid")
     */
    splitPromptAndInlineOptions(qBody) {
        if (!qBody || qBody.includes('\n')) return null;

        // Find where "A)" or "(A)" or "a." begins followed by later "B)" or "(B)"
        const firstOptMatch = qBody.match(/\s+([(\[]?A[.)\]]\s+.*)$/i);
        if (!firstOptMatch) return null;

        const promptPart = qBody.slice(0, firstOptMatch.index).trim();
        let restPart = firstOptMatch[1].trim();
        if (promptPart.length < 4) return null;

        let answer = null;
        const ansMatch = restPart.match(this.answerInlineRegex);
        if (ansMatch) {
            answer = ansMatch[1].toUpperCase();
            restPart = restPart.replace(this.answerInlineRegex, '').trim();
        }

        const options = this.parseInlineOptions(restPart, { options: [] });
        if (options && options.length >= 2) {
            return { prompt: promptPart, options, answer };
        }
        return null;
    }

    /**
     * Parse a line that contains multiple options side by side.
     * Supports both wide spacing ("A) Gold   B) Oxygen") and sequential single-space ("(A) 1 (B) 2 (C) 3 (D) 4").
     */
    parseInlineOptions(line, currentQuestion) {
        if (!line) return null;

        // 1. Wide-gap / tab-separated inline options
        const wideRegex = /(?:^|\s{2,}|\t+)[(\[]?([A-F])[.)\]\-:]\s+(.*?)(?=(?:\s{2,}|\t+)[(\[]?[A-F][.)\]\-:]\s+|$)/gi;
        const wideMatches = this.extractMatchesFromInlineRegex(wideRegex, line);
        if (wideMatches.length >= 2 && this.arePlausibleInlineOptions(wideMatches, currentQuestion)) {
            return wideMatches;
        }

        // 2. Single-space sequential options (e.g. "A) 10 B) 20 C) 30 D) 40" or "(A) Yes (B) No")
        const trimmed = line.trim();
        if (/^[(\[]?[A-F][.)\]]\s+/i.test(trimmed)) {
            const seqRegex = /(?:^|\s+)[(\[]?([A-F])[.)\]]\s+(.*?)(?=\s+[(\[]?[A-F][.)\]]\s+|$)/gi;
            const seqMatches = this.extractMatchesFromInlineRegex(seqRegex, trimmed);
            if (seqMatches.length >= 2 && this.areSequentialOptions(seqMatches)) {
                return seqMatches;
            }
        }

        return null;
    }

    extractMatchesFromInlineRegex(regex, text) {
        const matches = [];
        let match;
        while ((match = regex.exec(text)) !== null) {
            const key = match[1].toUpperCase();
            let optText = match[2].trim();
            let isMarkedCorrect = false;

            if (optText.includes('[x]') || optText.includes('(correct)') || optText.includes('[correct]')) {
                isMarkedCorrect = true;
                optText = optText.replace(/\[x\]|\(correct\)|\[correct\]|✓/gi, '').trim();
            }

            matches.push({ key, text: optText, isMarkedCorrect });
        }
        return matches;
    }

    arePlausibleInlineOptions(matches, currentQuestion) {
        if (currentQuestion && currentQuestion.options.length === 0) {
            return matches[0].key === 'A';
        }
        return true;
    }

    areSequentialOptions(matches) {
        for (let i = 1; i < matches.length; i++) {
            const prevCode = matches[i - 1].key.charCodeAt(0);
            const currCode = matches[i].key.charCodeAt(0);
            if (currCode !== prevCode + 1) return false;
        }
        return true;
    }

    /**
     * Safely adds or updates an option for a question
     */
    addOptionToQuestion(question, key, text) {
        const existing = question.options.find(o => o.key === key);
        if (existing) {
            existing.text = text;
        } else {
            question.options.push({ key: key.toUpperCase(), text: text });
        }
    }

    /**
     * Checks if line signals the start of an Answer Key / Solutions section
     */
    isAnswerKeyHeader(line) {
        return /^[-=*#\s]*(?:Answer\s*Key|Answer\s*Sheet|Answers(?:\s*(?:Key|Section))?|Solutions(?:\s*(?:Key|Section))?)\s*(?:[:\-–—.]\s*(?:\d|$)|$)/i.test(line.trim());
    }

    /**
     * Extracts answers and optional explanations from an Answer Key / Solutions section.
     * Supports:
     * - "Answer Key: 1. A, 2. C, 3. D"
     * - "1: A\n2: B" or "1 A  2 B"
     * - "1. (B) Because CSS stands for Cascading Style Sheets."
     */
    extractAnswerKeySection(text) {
        const answers = {};
        const explanations = {};
        const lines = text.split('\n');

        let startLineIndex = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (this.isAnswerKeyHeader(lines[i])) {
                startLineIndex = i;
                break;
            }
        }

        if (startLineIndex === -1) {
            return { startLineIndex: -1, answers, explanations };
        }

        const keyText = lines.slice(startLineIndex).join('\n');

        // 1. Standard paired key format: "1. A", "Q2: (B)", "3 - C"
        const pairRegex = /(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;])/gim;
        let match;
        while ((match = pairRegex.exec(keyText)) !== null) {
            const num = parseInt(match[1], 10);
            const ans = match[2].toUpperCase();
            if (num && ans && !answers[num]) {
                answers[num] = ans;
            }
        }

        // 2. Tabular format without delimiters: "1 A   2 B   3 C"
        if (Object.keys(answers).length === 0) {
            const spacePairRegex = /(?:^|\s)(\d{1,4})\s+[\(\[]?([A-F])[\)\]]?(?=$|\s|,|;)/gim;
            while ((match = spacePairRegex.exec(keyText)) !== null) {
                const num = parseInt(match[1], 10);
                const ans = match[2].toUpperCase();
                if (num && ans && !answers[num]) {
                    answers[num] = ans;
                }
            }
        }

        // 3. Detailed Solutions lines: "1. (B) Explanation text..."
        const keyLines = lines.slice(startLineIndex + 1);
        let currentSolNum = null;
        const pairCountRegex = /(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;])/gi;
        for (let j = 0; j < keyLines.length; j++) {
            const kLine = keyLines[j].trim();
            if (!kLine) continue;
            if (/^Source\s*:/i.test(kLine)) {
                currentSolNum = null;
                continue;
            }
            const multiPairs = [...kLine.matchAll(pairCountRegex)];
            if (multiPairs.length > 1) {
                multiPairs.forEach(m => {
                    const num = parseInt(m[1], 10);
                    if (!answers[num]) answers[num] = m[2].toUpperCase();
                });
                currentSolNum = null;
                continue;
            }
            const solMatch = kLine.match(/^(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?:\s*[-–—:.]?\s+(.*))?$/i);
            if (solMatch) {
                currentSolNum = parseInt(solMatch[1], 10);
                answers[currentSolNum] = solMatch[2].toUpperCase();
                const trailing = solMatch[3] ? solMatch[3].trim() : '';
                if (trailing.length > 4 && !/^Source\s*:/i.test(trailing)) {
                    explanations[currentSolNum] = trailing;
                }
            } else if (currentSolNum && explanations[currentSolNum]) {
                explanations[currentSolNum] += ' ' + kLine;
            }
        }

        return { startLineIndex, answers, explanations };
    }

    /**
     * Finalizes and cleans up a question object before adding
     */
    finalizeQuestion(q) {
        // Normalize question lines while preserving intentional line breaks for code
        if (q.question && !q.question.includes('```')) {
            const rawLines = q.question.split('\n');
            q.question = rawLines
                .map(l => l.trimEnd())
                .filter((l, idx, arr) => l.trim() || (idx > 0 && idx < arr.length - 1 && arr[idx - 1].trim()))
                .join('\n')
                .trim();
        }

        // Extract code snippet if present
        const codeAnalysis = this.extractQuestionAndCode(q.question);
        q.prompt = codeAnalysis.prompt;
        q.code = codeAnalysis.code;
        q.subPrompt = codeAnalysis.subPrompt;

        // Sort options A, B, C, D...
        q.options.sort((a, b) => a.key.localeCompare(b.key));

        // Clean option texts (collapse wrapped prose lines unless fenced code)
        q.options.forEach(opt => {
            if (opt.text.includes('```')) {
                opt.text = opt.text.trim();
            } else {
                opt.text = opt.text.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim();
            }
        });

        // Clean explanation
        if (q.explanation) {
            if (q.explanation.includes('```')) {
                q.explanation = q.explanation.trim();
            } else {
                q.explanation = q.explanation.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim();
            }
        }

        // If no explanation is found, generate an intuitive default explanation
        if (!q.explanation && q.correctAnswer) {
            const correctOpt = q.options.find(o => o.key === q.correctAnswer);
            if (correctOpt) {
                q.explanation = `Option ${q.correctAnswer} ("${correctOpt.text}") is the correct answer.`;
            } else {
                q.explanation = `Option ${q.correctAnswer} is the verified correct answer for this question.`;
            }
        }
    }

    /**
     * Splits a question string into prompt, code snippet, and optional sub-prompt.
     * Also formats code with clean indentation and newlines if it was extracted as a single line.
     * @param {string} rawText 
     * @returns {{ prompt: string, code: string|null, subPrompt: string|null }}
     */
    /**
     * Splits a question string into prompt, code snippet, and optional sub-prompt.
     * Robustly detects code in Markdown blocks, multi-line questions, single-line merged questions,
     * questions starting with preprocessor/import directives, or questions with code followed by a prompt.
     * @param {string} rawText 
     * @returns {{ prompt: string, code: string|null, subPrompt: string|null }}
     */
    extractQuestionAndCode(rawText) {
        if (!rawText || typeof rawText !== 'string') {
            return { prompt: '', code: null, subPrompt: null };
        }

        let trimmed = rawText.trim();
        if (/\$|\\[([]/.test(trimmed)) return { prompt: trimmed, code: null, subPrompt: null };
        // Strip any leading question numbering if passed directly
        trimmed = trimmed.replace(/^(?:(?:Question|Que|Q)\s*[-.:#]?\s*\d+|\d+\s*[.):\-]|\(\d+\))\s*/i, '').trim();

        // 1. Check for Markdown code fences ```lang ... ```
        const fenceMatch = trimmed.match(/([\s\S]*?)```(?:[a-zA-Z0-9_-]+)?\s*\n?([\s\S]*?)```([\s\S]*)/);
        if (fenceMatch) {
            const prompt = fenceMatch[1].trim();
            const code = this.formatCodeSnippet(fenceMatch[2].trim());
            const subPrompt = fenceMatch[3].trim() || null;
            return { prompt: prompt || 'Analyze the following code:', code, subPrompt };
        }

        // 2. Direct code-start indicator check (e.g. #include, using namespace, import, class, int main)
        // This directly handles merged single-line questions like:
        // "What is the output of the following C++ program? #include <iostream> using namespace std; int main() { ... }"
        const codeStartRegex = /(?:^|\s+)(#(?:include|define|pragma)\b|using\s+namespace\b|(?:public\s+|private\s+|protected\s+)?(?:class|struct|interface|enum)\b|(?:(?:int|void|float|double|bool|auto)\s+main\s*\()|def\s+\w+\s*\(|function\s+\w*\s*\(|from\s+\w+\s+import|import\s+(?:java|os|sys|math|react|[a-z0-9_.]+\*?);?)/i;
        const codeStartMatch = trimmed.match(codeStartRegex);
        if (codeStartMatch && codeStartMatch.index !== undefined) {
            const matchIndex = codeStartMatch.index + (codeStartMatch[0].startsWith(' ') ? 1 : 0);
            const promptPart = trimmed.slice(0, matchIndex).trim();
            const codePart = trimmed.slice(matchIndex).trim();

            if (this.hasCodeIndicators(codePart)) {
                const splitResult = this.splitTrailingQuestionFromCode(codePart);
                return {
                    prompt: promptPart || 'What is the output of the following code?',
                    code: this.formatCodeSnippet(splitResult.code),
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // 3. Multi-line question with code segment
        if (trimmed.includes('\n')) {
            const lines = trimmed.split('\n');
            let firstCodeIdx = -1;
            let lastCodeIdx = -1;

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i].trim();
                if (this.isCodeLine(line)) {
                    if (firstCodeIdx === -1) firstCodeIdx = i;
                    lastCodeIdx = i;
                } else if (firstCodeIdx !== -1) {
                    // Check if line continues a code block (closing brace, empty line, or comment)
                    if (line === '}' || line === '};' || line.startsWith('//') || line.startsWith('/*') || !line) {
                        lastCodeIdx = i;
                    }
                }
            }

            if (firstCodeIdx !== -1) {
                const promptLines = lines.slice(0, firstCodeIdx).map(l => l.trim()).filter(Boolean);
                const codeLines = lines.slice(firstCodeIdx, lastCodeIdx + 1);
                const subPromptLines = lines.slice(lastCodeIdx + 1).map(l => l.trim()).filter(Boolean);

                const prompt = promptLines.join(' ').trim();
                const rawCodeBlock = codeLines.join('\n').trimEnd();
                const subPrompt = subPromptLines.length > 0 ? subPromptLines.join(' ').trim() : null;

                // Validate that the detected block genuinely contains code syntax (not wrapped English prose)
                if (rawCodeBlock.length > 0 && this.isGenuineCodeBlock(rawCodeBlock)) {
                    return {
                        prompt: prompt || 'What is the output of the following code?',
                        code: this.formatCodeSnippet(rawCodeBlock),
                        subPrompt: subPrompt
                    };
                }
            }
        }

        // 4. Single-line code boundary detection using ? or : followed by code keywords
        // e.g. "What is the output of the following code? int a = 5; int b = 10; cout << (a + b);"
        const punctuationBoundary = trimmed.match(/^(.*?[?:])\s+((?:(?:public\s+|private\s+|protected\s+|static\s+|const\s+|let\s+|var\s+|auto\s+)?(?:int|void|float|double|char|bool|long|short|unsigned|class|struct|def|function|String|size_t)\b|for\s*\(|while\s*\(|if\s*\(|cout\s*<<|cin\s*>>|printf\s*\(|scanf\s*\(|print\s*\(|console\.log|System\.out|std::|[a-zA-Z_]\w*\s*=\s*).*)$/i);
        if (punctuationBoundary) {
            const promptPart = punctuationBoundary[1].trim();
            const codePart = punctuationBoundary[2].trim();
            if (this.hasCodeIndicators(codePart)) {
                const splitResult = this.splitTrailingQuestionFromCode(codePart);
                return {
                    prompt: promptPart,
                    code: this.formatCodeSnippet(splitResult.code),
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // 5. Question intro phrasing detection (e.g. "What will the following C++ program print...")
        const introRegex = /^(.*?(?:output\s+(?:of|from)\s+(?:the\s+)?(?:following|given).*?(?:code|snippet|program|function)?|consider\s+(?:the\s+)?(?:following|given)?.*?(?:code|snippet|program)?|what\s+will\s+(?:the\s+following|this|the\s+given)\s+.*?(?:print|output|return)|given\s+the\s+(?:following|given)?\s*.*?(?:code|function|snippet|program))[:?]?)\s+([a-zA-Z#_].*)/i;
        const introMatch = trimmed.match(introRegex);
        if (introMatch) {
            const promptCandidate = introMatch[1].trim();
            const restCandidate = introMatch[2].trim();

            if (this.hasCodeIndicators(restCandidate)) {
                const splitResult = this.splitTrailingQuestionFromCode(restCandidate);
                return {
                    prompt: promptCandidate,
                    code: this.formatCodeSnippet(splitResult.code),
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // 6. Code indicator check where code comes first, followed by question prompt
        // e.g. "int a = 5; int b = 10; cout << (a + b); What will be printed?"
        if (this.hasCodeIndicators(trimmed)) {
            const splitResult = this.splitTrailingQuestionFromCode(trimmed);
            if (splitResult.code && splitResult.subPrompt) {
                return {
                    prompt: 'Consider the following code:',
                    code: this.formatCodeSnippet(splitResult.code),
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        return {
            prompt: trimmed.replace(/\s+/g, ' '),
            code: null,
            subPrompt: null
        };
    }

    /**
     * Checks if a single line genuinely resembles programming code (and not wrapped English prose
     * starting with words like "for.", "if ", "from ", "return ", "protected ", "short ", etc.).
     */
    isCodeLine(line) {
        if (!line) return false;
        const trimmed = line.trim();

        // Preprocessor directives
        if (/^#(?:include|define|ifdef|ifndef|endif|pragma)\b/.test(trimmed)) return true;

        // Opening or closing braces
        if (/[{}]$/.test(trimmed) || /^[{}()\[\];]+$/.test(trimmed)) return true;

        // Statement ending with semicolon AND containing code syntax (assignment, call, brackets, or C keyword)
        if (/;$/.test(trimmed) && (
            /[=()<>\[\]]|->|::|<<|>>|\+\+|--/.test(trimmed) ||
            /^(?:using\s+namespace|return|break|continue|int|float|double|char|bool|void|long|short|unsigned|const|let|var|auto|typedef)\b/.test(trimmed)
        )) {
            return true;
        }

        // Control flow with parentheses or Python block colon (never bare "for." or "if the")
        if (/^(?:for|while|if|else\s+if|switch|catch)\s*\(/.test(trimmed)) return true;
        if (/^(?:for\s+.+|while\s+.+|if\s+.+|elif\s+.+|else|try|except.*|finally|def\s+\w+\s*\(.*\)|class\s+\w+.*):\s*(?:#.*)?$/.test(trimmed)) return true;
        if (/^(?:else|try|do)\s*\{/.test(trimmed)) return true;

        // Function / class / method declarations
        if (/^(?:public|private|protected|static|async|virtual|inline)?\s*(?:class|struct|interface|enum|def|function)\s+\w+\s*[\({:]/.test(trimmed)) return true;
        if (/^(?:int|void|float|double|char|bool|long|short|unsigned|String|auto)\s+\w+\s*(?:\(|=|\[|;)/.test(trimmed)) return true;
        if (/^(?:const|let|var)\s+[a-zA-Z_$]\w*\s*=/.test(trimmed)) return true;

        // Explicit import syntax (Python / Java / JS)
        if (/^from\s+[a-zA-Z_][\w.]*\s+import\b/.test(trimmed)) return true;
        if (/^import\s+(?:[\w.*{}, ]+\s+from\s+['"]|[a-zA-Z_][\w.]*(?:\s+as\s+\w+)?\s*[;,]?$)/.test(trimmed)) return true;

        // Standard I/O or method calls
        if (/(?:cout\s*<<|cin\s*>>|printf\s*\(|scanf\s*\(|System\.out\.|console\.log\s*\(|print\s*\(|[a-zA-Z_$]\w*\.[a-zA-Z_$]\w*\()/.test(trimmed)) return true;

        // Code syntax operators (require non-prose syntax like ->, ::, <<, >>, ++, --, ==, !=, +=, &&, ||)
        if (/(?:->|::|<<|>>|\+\+|--|==|!=|\+=|-=|\*=|\/=|&&|\|\|)/.test(trimmed)) return true;

        // Variable assignment at start of line (e.g. x = [1, 2, 3] or count = 0)
        if (/^[a-zA-Z_]\w*(?:\[[^\]]*\])?\s*=\s*(?:[\[\(\{'"]|\d+|True|False|None|null|true|false|[a-zA-Z_]\w*(?:\s*[+\-*/%]\s*|\s*\(|$))/.test(trimmed)) return true;

        return false;
    }

    /**
     * Validates a candidate multi-line code block to ensure it actually contains code
     * rather than a single wrapped prose line.
     */
    isGenuineCodeBlock(block) {
        if (!block) return false;
        const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return false;

        if (this.hasCodeIndicators(block)) return true;

        // Allow multi-line Python / pseudocode or assignment blocks
        return lines.some(l =>
            /^(?:#include|#define|def\s+\w+\s*\(|class\s+\w+.*:|from\s+\S+\s+import\b|for\s+.+:|while\s+.+:|if\s+.+:|print\s*\(|console\.log\s*\(|System\.out\.)/.test(l) ||
            /^[a-zA-Z_]\w*(?:\[[^\]]*\])?\s*=\s*(?:[\[\(\{'"]|\d+|True|False|None|null|true|false)/.test(l) ||
            /[{}]/.test(l)
        );
    }

    /**
     * Checks if a string contains code indicators
     */
    hasCodeIndicators(str) {
        if (!str) return false;
        const semicolonCount = (str.match(/;/g) || []).length;
        const braceCount = (str.match(/[{}]/g) || []).length;
        const preprocessorMatch = /#(?:include|define|pragma)\b/.test(str);
        const keywordMatch = /(?:#include|def\s+\w+|for\s*\(|while\s*\(|cout\s*<<|cin\s*>>|printf\s*\(|System\.out|console\.log|int\s+\w+|float\s+\w+|char\s+\w+|return\b|using\s+namespace)/.test(str);

        return preprocessorMatch ||
               (semicolonCount >= 1 && (braceCount >= 1 || keywordMatch)) || 
               (keywordMatch && (semicolonCount >= 1 || braceCount >= 1)) ||
               (semicolonCount >= 2);
    }

    /**
     * Formats code with proper newlines and indentation.
     * Especially useful when code from PDF is squished into one line.
     */
    formatCodeSnippet(rawCode) {
        if (!rawCode || typeof rawCode !== 'string') return '';
        let code = rawCode.trim();

        // 1. Separate preprocessor directives (#include <...>, #include "...", #define ...)
        code = code.replace(/(#(?:include\s*<[^>]+>|include\s*"[^"]+"|define\s+[^\n;]+|pragma\s+[^\n;]+))\s*/gi, '$1\n');

        // Ensure proper blank line between includes/namespaces and code blocks
        code = code.replace(/(using\s+namespace\s+[^;]+;)\s*(?=(?:int|void|float|double|char|bool|class|struct|def)\s+\w+)/gi, '$1\n\n');

        // 2. Token-by-token formatting with state machine
        let formatted = '';
        let inParen = 0;       // tracks ( ... ) so semicolons in for(;;) don't break lines
        let inBracket = 0;     // tracks [ ... ]
        let inSingleQuote = false;
        let inDoubleQuote = false;
        let indentLevel = 0;
        const indentStr = () => '    '.repeat(Math.max(0, indentLevel));

        const skipSpacesAndSingleNewline = (idx) => {
            while (code[idx + 1] === ' ' || code[idx + 1] === '\t') idx++;
            if (code[idx + 1] === '\r' && code[idx + 2] === '\n') idx += 2;
            else if (code[idx + 1] === '\n') idx++;
            while (code[idx + 1] === ' ' || code[idx + 1] === '\t') idx++;
            return idx;
        };

        for (let i = 0; i < code.length; i++) {
            const ch = code[i];
            const prevCh = i > 0 ? code[i - 1] : '';

            // Handle string and char literals
            if (ch === '"' && prevCh !== '\\' && !inSingleQuote) {
                inDoubleQuote = !inDoubleQuote;
                formatted += ch;
                continue;
            }
            if (ch === "'" && prevCh !== '\\' && !inDoubleQuote) {
                inSingleQuote = !inSingleQuote;
                formatted += ch;
                continue;
            }
            if (inDoubleQuote || inSingleQuote) {
                formatted += ch;
                continue;
            }

            // Track parentheses and brackets
            if (ch === '(') inParen++;
            else if (ch === ')') inParen = Math.max(0, inParen - 1);
            else if (ch === '[') inBracket++;
            else if (ch === ']') inBracket = Math.max(0, inBracket - 1);

            // Handle newline already in source
            if (ch === '\n') {
                formatted += '\n' + indentStr();
                while (code[i + 1] === ' ' || code[i + 1] === '\t') i++;
                continue;
            }

            // Handle opening brace {
            if (ch === '{') {
                indentLevel++;
                if (formatted.length > 0 && !/\s$/.test(formatted)) {
                    formatted += ' ';
                }
                formatted += '{\n' + indentStr();
                i = skipSpacesAndSingleNewline(i);
                continue;
            }

            // Handle closing brace }
            if (ch === '}') {
                indentLevel = Math.max(0, indentLevel - 1);
                if (!formatted.endsWith('\n' + indentStr())) {
                    formatted = formatted.trimEnd() + '\n' + indentStr();
                }
                formatted += '}';
                const rest = code.slice(i + 1).trim();
                if (rest && !/^(?:;|else\b|catch\b|while\s*\(|,|\))/.test(rest)) {
                    formatted += '\n' + indentStr();
                    i = skipSpacesAndSingleNewline(i);
                } else if (rest && /^(?:else\b|catch\b)/.test(rest)) {
                    formatted += ' ';
                    while (code[i + 1] === ' ' || code[i + 1] === '\t') i++;
                } else {
                    while (code[i + 1] === ' ' || code[i + 1] === '\t') i++;
                }
                continue;
            }

            // Handle semicolon ;
            if (ch === ';' && inParen === 0 && inBracket === 0) {
                formatted += ';';
                const rest = code.slice(i + 1).trim();
                if (rest && rest[0] !== '}') {
                    formatted += '\n' + indentStr();
                    i = skipSpacesAndSingleNewline(i);
                } else {
                    while (code[i + 1] === ' ' || code[i + 1] === '\t') i++;
                }
                continue;
            }

            formatted += ch;
        }

        // Post-processing cleanup: normalize excessive blank lines
        const lines = formatted.split('\n');
        const cleanedLines = [];
        let prevEmpty = false;

        for (let j = 0; j < lines.length; j++) {
            const trimmedLine = lines[j].trimEnd();
            if (trimmedLine.trim() === '') {
                if (!prevEmpty && cleanedLines.length > 0) {
                    cleanedLines.push('');
                    prevEmpty = true;
                }
            } else {
                cleanedLines.push(trimmedLine);
                prevEmpty = false;
            }
        }

        return cleanedLines.join('\n').trim();
    }

    /**
     * Detects if a code block is followed by a question prompt
     */
    splitTrailingQuestionFromCode(str) {
        const trailingQMatch = str.match(/^([\s\S]*?[};])\s+((?:What|Find|Which|The\s+output|Determine|Calculate|How\s+many|Predict)\b[\s\S]*|\?)$/i);
        if (trailingQMatch) {
            return {
                code: trailingQMatch[1].trim(),
                subPrompt: trailingQMatch[2].trim()
            };
        }
        return {
            code: str,
            subPrompt: null
        };
    }

    /**
     * Validates and cleans MCQs, handling missing answers gracefully
     */
    cleanAndValidateMCQs(rawList) {
        const valid = [];

        rawList.forEach((q, idx) => {
            // Must have question text and at least 2 options
            if (!q.question || q.question.length < 3) return;
            if (!q.options || q.options.length < 2) return;

            // If no correct answer was detected anywhere in PDF:
            // Default to 'A' or first option so the quiz is playable, and mark flag for user review
            let answerAutoAssigned = false;
            if (!q.correctAnswer) {
                q.correctAnswer = q.options[0].key;
                answerAutoAssigned = true;
                if (!q.explanation) {
                    q.explanation = `Option ${q.correctAnswer} is selected as the answer (verify in Question Editor if needed).`;
                }
            }

            valid.push({
                id: idx + 1,
                number: q.number || (idx + 1),
                question: q.question,
                prompt: q.prompt || q.question,
                code: q.code || null,
                subPrompt: q.subPrompt || null,
                options: q.options,
                correctAnswer: q.correctAnswer.toUpperCase(),
                explanation: q.explanation || `Option ${q.correctAnswer} is the correct choice.`,
                answerAutoAssigned
            });
        });

        return valid;
    }
}

// Export for browser
if (typeof window !== 'undefined') {
    window.MCQParser = MCQParser;
}
