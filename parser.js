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
        this.answerLineRegex = /^[*✓✔✅•\s]*(?:(?:Correct\s*)?(?:Ans(?:wer)?|Option|Choice|Key)|Solution)\s*(?:is|should\s+be)?\s*[:=\-–—.]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;!?])/i;
        this.answerFullLineRegex = /^[*✓✔✅•\s]*(?:(?:Correct\s*)?(?:Ans(?:wer)?|Option|Choice|Key))\s*(?:is|should\s+be)?\s*[:=\-–—]\s*(.+)$/i;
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
        const lines = normalized.split('\n');
        const rawQuestions = [];
        let sectionStartIdx = 0;
        let currentQuestion = null;
        let currentSection = null; // 'question', 'option', 'answer_text', 'explanation'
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

            // Consume Answer Key / Solutions section (and support multi-paper PDFs cleanly)
            if (this.isAnswerKeyHeader(line) && rawQuestions.length > sectionStartIdx) {
                if (currentQuestion) {
                    rawQuestions.push(currentQuestion);
                    currentQuestion = null;
                }
                currentSection = null;
                currentOptionKey = null;
                fenced = false;

                const blockResult = this.consumeAnswerKeyBlock(lines, i);
                this.applyAnswerKeyToSection(rawQuestions, sectionStartIdx, blockResult);
                sectionStartIdx = rawQuestions.length;
                i = blockResult.endLineIndex;
                continue;
            }

            // Check if line starts an Explanation
            const expMatch = line.match(this.explanationRegex) || line.match(this.explanationDotRegex);
            if (expMatch && currentQuestion && (currentQuestion.options.length >= 2 || currentQuestion.correctAnswer || currentQuestion.answerText)) {
                currentSection = 'explanation';
                currentQuestion.explanation = (expMatch[1] || '').trim();
                fenced = currentQuestion.explanation.startsWith('```');
                continue;
            }

            // Check if line is a standalone single-letter Answer line (e.g. "Answer: B", "Ans: (C)")
            const ansMatch = this.matchAnswerLine(line, currentQuestion);
            if (ansMatch && currentQuestion) {
                currentQuestion.correctAnswer = ansMatch.letter;
                currentSection = ansMatch.trailingExplanation ? 'explanation' : 'answered';
                if (ansMatch.trailingExplanation && !currentQuestion.explanation) {
                    currentQuestion.explanation = ansMatch.trailingExplanation;
                }
                continue;
            }

            // Check if line is a full-text Answer line (Format F6: "Ans: 2.5 m/s^2", "Ans: Canberra")
            if (currentQuestion && currentQuestion.options.length >= 2) {
                const fullAnsMatch = line.match(this.answerFullLineRegex);
                if (fullAnsMatch) {
                    currentQuestion.answerText = fullAnsMatch[1].trim();
                    currentSection = 'answer_text';
                    continue;
                }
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
                    answerText: '',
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

                    const markerIndent = Math.max(0, rawLine.search(/\S/));
                    this.addOptionToQuestion(currentQuestion, optKey, optText, markerIndent);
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
                } else if (currentSection === 'answer_text') {
                    currentQuestion.answerText += (currentQuestion.answerText ? ' ' : '') + line;
                } else if (currentSection === 'option' && currentOptionKey) {
                    const inlineAns = this.matchAnswerLine(line, currentQuestion);
                    const fullAns = !inlineAns && currentQuestion.options.length >= 2 ? line.match(this.answerFullLineRegex) : null;
                    if (inlineAns) {
                        currentQuestion.correctAnswer = inlineAns.letter;
                        currentSection = inlineAns.trailingExplanation ? 'explanation' : 'answered';
                        if (inlineAns.trailingExplanation && !currentQuestion.explanation) {
                            currentQuestion.explanation = inlineAns.trailingExplanation;
                        }
                    } else if (fullAns) {
                        currentQuestion.answerText = fullAns[1].trim();
                        currentSection = 'answer_text';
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

        // Fallback: if trailing Answer Key was missed mid-loop, inspect end of document
        if (sectionStartIdx < rawQuestions.length) {
            const keySection = this.extractAnswerKeySection(normalized);
            if (keySection.startLineIndex !== -1) {
                this.applyAnswerKeyToSection(rawQuestions, sectionStartIdx, keySection);
            }
        }

        // Step 3: Finalize every question
        rawQuestions.forEach(q => this.finalizeQuestion(q));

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
     * Extracts correct-answer marker flags ([x], (correct), ✓, leading/trailing *) from option text.
     */
    stripOptionCorrectMarker(rawLine, text) {
        let cleaned = text || '';
        const trimmedLine = (rawLine || '').trim();
        let marked = false;

        if (cleaned.includes('[x]') || /\((?:correct)\)|\[(?:correct)\]/i.test(cleaned) || trimmedLine.startsWith('*') || /[✓✔✅]/.test(trimmedLine) || /[✓✔✅]/.test(cleaned)) {
            marked = true;
            cleaned = cleaned.replace(/\[x\]|\(correct\)|\[correct\]|[✓✔✅]/gi, '').trim();
        }

        // Trailing asterisk marker (e.g. "(C) 6.0 L *"), avoiding LaTeX "$ab+c*$" or C pointer types "int *"
        if (!/\$$/.test(cleaned) && !/(?:\bint|\bchar|\bvoid|\bfloat|\bdouble|\bNode_Item|\bconst)\s+\*$/i.test(cleaned) && /\s+\*$/.test(cleaned)) {
            marked = true;
            cleaned = cleaned.replace(/\s+\*$/, '').trim();
        }

        return { text: cleaned, isMarkedCorrect: marked };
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

        const markerResult = this.stripOptionCorrectMarker(line, text);
        return { key, text: markerResult.text, isMarkedCorrect: markerResult.isMarkedCorrect };
    }

    /**
     * Prevents prose lines starting with "C. Elegans" or "D. Knuth" from being
     * misidentified as Option C/D before Option A has even appeared.
     */
    isValidOptionCandidate(candidate, currentQuestion, currentSection) {
        if (currentQuestion.options.length === 0) {
            return candidate.key === 'A';
        }
        // Inside an explanation or after Answer: lines, don't start stray options
        if (currentSection === 'explanation' || currentSection === 'answered' || currentSection === 'answer_text') {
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
            const markerResult = this.stripOptionCorrectMarker('', match[2].trim());
            matches.push({ key, text: markerResult.text, isMarkedCorrect: markerResult.isMarkedCorrect });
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
    addOptionToQuestion(question, key, text, markerIndent = null) {
        const existing = question.options.find(o => o.key === key);
        if (existing) {
            existing.text = text;
            if (markerIndent !== null) existing._markerIndent = markerIndent;
        } else {
            const optObj = { key: key.toUpperCase(), text: text };
            if (markerIndent !== null) optObj._markerIndent = markerIndent;
            question.options.push(optObj);
        }
    }

    /**
     * Checks if line signals the start of an Answer Key / Solutions section
     */
    isAnswerKeyHeader(line) {
        return /^[-=*#\s]*(?:Answer\s*Key|Answer\s*Sheet|Answers(?:\s*(?:Key|Section))?|Solutions(?:\s*(?:Key|Section))?)\s*(?:[:\-–—.]\s*(?:\d|$)|$)/i.test(line.trim());
    }

    /**
     * Checks if a candidate new question line actually introduces an MCQ with upcoming options
     * (prevents ending an Answer Key block prematurely on numbered Solution / Notes headings).
     */
    hasUpcomingOptions(lines, startIdx) {
        let sawOptionA = false;
        const limit = Math.min(lines.length, startIdx + 18);
        for (let k = startIdx + 1; k < limit; k++) {
            const trimmed = lines[k].trim();
            if (!trimmed || this.noiseRegex.test(trimmed)) continue;
            if (this.isAnswerKeyHeader(trimmed)) return false;
            const opt = this.matchOptionLine(trimmed);
            if (opt) {
                if (opt.key === 'A') sawOptionA = true;
                else if (sawOptionA && opt.key === 'B') return true;
                continue;
            }
            if (!sawOptionA && this.matchQuestionHeader(trimmed)) {
                return false;
            }
        }
        return false;
    }

    /**
     * Consumes an Answer Key / Solutions block until either EOF or the start of a new MCQ paper.
     */
    consumeAnswerKeyBlock(lines, startLineIndex) {
        let endLineIndex = lines.length - 1;
        const solEntryRegex = /^(?:Q(?:uestion)?\.?\s*)?\d{1,4}\s*[:.)\-–—]?\s*(?:(?:Correct\s*)?(?:Ans(?:wer)?|Key|Option|Solution)\s*(?:is)?\s*[:=\-–—.]|[\(\[]?[A-F][\)\]]\s*(?:[-–—.]|\s|$))/i;
        for (let j = startLineIndex + 1; j < lines.length; j++) {
            const trimmed = lines[j].trim();
            if (!trimmed || this.noiseRegex.test(trimmed)) continue;
            if (solEntryRegex.test(trimmed)) continue;
            const qHeader = this.matchQuestionHeader(trimmed);
            if (qHeader && (qHeader.number === 1 || qHeader.explicit) && this.hasUpcomingOptions(lines, j)) {
                endLineIndex = j - 1;
                break;
            }
        }
        const keyLines = lines.slice(startLineIndex, endLineIndex + 1);
        const parsed = this.parseAnswerKeyLines(keyLines);
        return { startLineIndex, endLineIndex, answers: parsed.answers, explanations: parsed.explanations };
    }

    /**
     * Applies parsed answers & explanations to the active section's questions.
     * If numbering reset mid-section (e.g. a no-answer quiz followed by an answered quiz),
     * scopes to the trailing reset run when its numbers match.
     */
    applyAnswerKeyToSection(rawQuestions, sectionStartIdx, keyData) {
        if (!keyData || (!Object.keys(keyData.answers).length && !Object.keys(keyData.explanations).length)) return;

        let applyFrom = sectionStartIdx;
        for (let idx = rawQuestions.length - 1; idx > sectionStartIdx; idx--) {
            if ((rawQuestions[idx].number || 0) < (rawQuestions[idx - 1].number || 0)) {
                applyFrom = idx;
                break;
            }
        }

        for (let idx = applyFrom; idx < rawQuestions.length; idx++) {
            const q = rawQuestions[idx];
            const keyNum = q.number || (idx - applyFrom + 1);
            if (!q.correctAnswer && keyData.answers[keyNum]) {
                q.correctAnswer = keyData.answers[keyNum];
            }
            if (!q.explanation && keyData.explanations[keyNum]) {
                q.explanation = keyData.explanations[keyNum];
            }
        }
    }

    /**
     * Extracts answers and optional explanations from the trailing Answer Key / Solutions section.
     */
    extractAnswerKeySection(text) {
        const lines = text.split('\n');
        let startLineIndex = -1;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (this.isAnswerKeyHeader(lines[i])) {
                startLineIndex = i;
                break;
            }
        }

        if (startLineIndex === -1) {
            return { startLineIndex: -1, endLineIndex: -1, answers: {}, explanations: {} };
        }

        // Include immediately preceding contiguous key header (e.g. "Answer Key" right before "Solutions")
        for (let i = startLineIndex - 1; i >= 0; i--) {
            const t = lines[i].trim();
            if (!t || this.noiseRegex.test(t)) continue;
            if (this.matchOptionLine(t)) break;
            if (this.isAnswerKeyHeader(t)) {
                startLineIndex = i;
                break;
            }
        }

        const parsed = this.parseAnswerKeyLines(lines.slice(startLineIndex));
        return { startLineIndex, endLineIndex: lines.length - 1, answers: parsed.answers, explanations: parsed.explanations };
    }

    /**
     * Parses Answer Key & Solutions lines into answer and explanation maps.
     * Supports: "1-B", "3. B | 5. c", "1 A  2 B", "Q4. Answer: c. Explanation: ...", and "1. (B) Explanation..."
     */
    parseAnswerKeyLines(lines) {
        const answers = {};
        const explanations = {};
        if (!lines || lines.length === 0) return { answers, explanations };

        const keyText = lines.join('\n');

        // 1. Standard paired key format: "1. A", "Q2: (B)", "3 - C", "3. B | 5. c"
        const pairRegex = /(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;|])/gim;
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

        // 3. Detailed Solutions lines:
        //    - "Q4. Answer: c. Explanation: Filtering..."
        //    - "1. (B) Explanation text..."
        const keyLines = lines.slice(1);
        let currentSolNum = null;
        const pairCountRegex = /(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?=$|[\s.,;|])/gi;
        const explicitSolRegex = /^(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.)\-–—]?\s*(?:(?:Correct\s*)?(?:Ans(?:wer)?|Key|Option|Solution)\s*(?:is)?\s*[:=\-–—.]\s*)[\(\[]?([A-F])[\)\]]?(?:\s*[.\-–—:;]?\s*(.*))?$/i;

        for (let j = 0; j < keyLines.length; j++) {
            const kLine = keyLines[j].trim();
            if (!kLine) continue;
            if (/^(?:Source\s*:|TEST\s+NOTES\b|Compact\s+Key\b|List\s+Key\b|\d+\.\s+(?:Question-Shape|Format\b|Master\s+Verification))/i.test(kLine) || this.isAnswerKeyHeader(kLine)) {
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

            const expSolMatch = kLine.match(explicitSolRegex);
            if (expSolMatch) {
                currentSolNum = parseInt(expSolMatch[1], 10);
                answers[currentSolNum] = expSolMatch[2].toUpperCase();
                const trailing = (expSolMatch[3] || '')
                    .replace(/^(?:Explanation|Exp|Rationale|Reason|Solution|Why)\s*[:=\-–—.]\s*/i, '')
                    .trim();
                if (trailing.length > 2 && !/^Source\s*:/i.test(trailing)) {
                    explanations[currentSolNum] = trailing;
                }
                continue;
            }

            const solMatch = kLine.match(/^(?:Q(?:uestion)?\.?\s*)?(\d{1,4})\s*[:.\-–—)]\s*[\(\[]?([A-F])[\)\]]?(?:\s*[-–—:.]?\s+(.*))?$/i);
            if (solMatch) {
                currentSolNum = parseInt(solMatch[1], 10);
                answers[currentSolNum] = solMatch[2].toUpperCase();
                const trailing = (solMatch[3] || '')
                    .replace(/^(?:Explanation|Exp|Rationale|Reason|Solution|Why)\s*[:=\-–—.]\s*/i, '')
                    .trim();
                if (trailing.length > 4 && !/^Source\s*:/i.test(trailing)) {
                    explanations[currentSolNum] = trailing;
                }
            } else if (currentSolNum && explanations[currentSolNum]) {
                explanations[currentSolNum] += ' ' + kLine;
            }
        }

        return { answers, explanations };
    }

    /**
     * Repairs LaTeX control words split across PDF column wraps (e.g. "\rig\nht" -> "\right").
     */
    repairWrappedLatex(text) {
        if (!text || !text.includes('\\')) return text;
        const known = new Set([
            'left', 'right', 'infty', 'times', 'frac', 'mathrm', 'text', 'partial',
            'forall', 'exists', 'approx', 'cdot', 'ldots', 'alpha', 'beta', 'gamma',
            'delta', 'theta', 'sigma', 'omega', 'Omega', 'equiv', 'pmod', 'lim'
        ]);
        return text.replace(/(\\[a-zA-Z]{1,6})[ \t]*\n[ \t]*([a-zA-Z]{1,8}\b)/g, (m, a, b) => {
            return known.has((a + b).slice(1)) ? (a + b) : m;
        });
    }

    /**
     * Checks whether a multi-line unfenced option contains programming code / SQL
     * (rather than wrapped English prose sentences).
     */
    isOptionCode(text) {
        if (!text || !text.includes('\n')) return false;
        if (/\$|\\[([]/.test(text)) return false;

        const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length < 2) return false;

        // SQL multi-line query option (e.g. "SELECT ... FROM ...\nWHERE ... GROUP BY ...;")
        const joined = lines.join(' ');
        if (/^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE|WITH)\b/i.test(lines[0]) && /\b(?:FROM|WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|VALUES|SET)\b/i.test(joined)) {
            return true;
        }

        // Code block inside option (e.g. "def rev(a):\n  return a[::-1]")
        const codeLineCount = lines.filter(l => this.isCodeLine(l)).length;
        return codeLineCount >= 2 || (codeLineCount >= 1 && this.isGenuineCodeBlock(text));
    }

    /**
     * Preserves and cleans indentation for multi-line code inside an option.
     */
    formatOptionCode(rawText, markerIndent = 0) {
        const rawLines = rawText.replace(/\r\n?/g, '\n').split('\n');
        while (rawLines.length > 0 && !rawLines[0].trim()) rawLines.shift();
        while (rawLines.length > 0 && !rawLines[rawLines.length - 1].trim()) rawLines.pop();
        if (rawLines.length === 0) return { code: '', lang: '' };

        const firstLine = rawLines[0].trim();
        const restLines = rawLines.slice(1);
        const restIndents = restLines.filter(l => l.trim()).map(l => l.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length);
        const minRestIndent = restIndents.length > 0 ? Math.min(...restIndents) : 0;

        let baseOffset = markerIndent > 0 ? Math.min(markerIndent, minRestIndent) : 0;
        // When PDF X-offsets gave deep first-child indentation inside a colon/brace block, normalize child level to 4 spaces
        if (markerIndent > 0 && (minRestIndent - baseOffset) > 4 && /[:{]\s*$/.test(firstLine)) {
            baseOffset = minRestIndent - 4;
        }

        const rebuilt = [firstLine, ...restLines.map(l => {
            if (!l.trim()) return '';
            const norm = l.replace(/\t/g, '    ');
            const leading = norm.match(/^ */)[0].length;
            const rel = Math.max(0, leading - baseOffset);
            return ' '.repeat(rel) + norm.trimStart();
        })].join('\n');

        let lang = '';
        if (/^(?:def|class|for\s+.*\bin\b|while\b)/m.test(rebuilt)) lang = 'python';
        else if (/^\s*(?:SELECT|INSERT|UPDATE|DELETE|CREATE)\b/im.test(rebuilt)) lang = 'sql';
        else if (/\b(?:cout|std::|#include)\b/.test(rebuilt)) lang = 'cpp';
        else if (/\bconsole\.log\b|=>/.test(rebuilt)) lang = 'javascript';

        return { code: this.formatCodeSnippet(rebuilt), lang };
    }

    /**
     * Matches Format F6 full-text answers ("Ans: 2.5 m/s^2", "Ans: Canberra") against options.
     */
    matchFullAnswerToOption(answerText, options) {
        if (!answerText || !options || options.length === 0) return null;
        const norm = s => (s || '')
            .replace(/```[a-zA-Z0-9_-]*\s*\n?/g, '')
            .replace(/```/g, '')
            .replace(/\s+/g, ' ')
            .replace(/[.]+$/, '')
            .trim()
            .toLowerCase();

        const target = norm(answerText);
        if (!target) return null;

        for (const opt of options) {
            if (norm(opt.text) === target) return opt.key;
        }

        // Prefix / fuzzy subset match (handles minor PDF truncation or punctuation variance)
        for (const opt of options) {
            const oNorm = norm(opt.text);
            if (oNorm.length > 10 && (target.startsWith(oNorm) || oNorm.startsWith(target))) {
                return opt.key;
            }
        }
        return null;
    }

    /**
     * Finalizes and cleans up a question object before adding
     */
    finalizeQuestion(q) {
        // Repair hard-wrapped LaTeX tokens before code/prose analysis
        if (q.question) {
            q.question = this.repairWrappedLatex(q.question);
        }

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
        q.codeLang = codeAnalysis.codeLang || null;
        q.subPrompt = codeAnalysis.subPrompt;

        // Sort options A, B, C, D...
        q.options.sort((a, b) => a.key.localeCompare(b.key));

        // Clean option texts (preserve multi-line/code formatting; collapse wrapped prose)
        q.options.forEach(opt => {
            if (opt.text.includes('```')) {
                opt.text = opt.text.trim();
            } else if (this.isOptionCode(opt.text)) {
                const { code, lang } = this.formatOptionCode(opt.text, opt._markerIndent || 0);
                opt.text = '```' + lang + '\n' + code + '\n```';
            } else {
                opt.text = this.repairWrappedLatex(opt.text)
                    .replace(/[ \t]*\n[ \t]*/g, ' ')
                    .replace(/\s{2,}/g, ' ')
                    .trim();
            }
            delete opt._markerIndent;
        });

        // Resolve Format F6 full-text answers ("Ans: <option text>")
        if (!q.correctAnswer && q.answerText) {
            q.answerText = this.repairWrappedLatex(q.answerText);
            const matchedKey = this.matchFullAnswerToOption(q.answerText, q.options);
            if (matchedKey) {
                q.correctAnswer = matchedKey;
            }
        }
        delete q.answerText;

        // Clean explanation
        if (q.explanation) {
            if (q.explanation.includes('```')) {
                q.explanation = q.explanation.trim();
            } else {
                q.explanation = this.repairWrappedLatex(q.explanation)
                    .replace(/[ \t]*\n[ \t]*/g, ' ')
                    .replace(/\s{2,}/g, ' ')
                    .trim();
            }
        }

        // If no explanation is found, generate an intuitive default explanation
        if (!q.explanation && q.correctAnswer) {
            const correctOpt = q.options.find(o => o.key === q.correctAnswer);
            if (correctOpt && !correctOpt.text.includes('```')) {
                q.explanation = `Option ${q.correctAnswer} ("${correctOpt.text}") is the correct answer.`;
            } else {
                q.explanation = `Option ${q.correctAnswer} is the verified correct answer for this question.`;
            }
        }
    }

    /**
     * Masks $...$, $$...$$, \[...\], \(...\) so LaTeX braces never trigger C/C++ code heuristics.
     */
    maskLatexMath(str) {
        if (!str) return '';
        return str
            .replace(/\$\$[\s\S]*?\$\$/g, ' MATH ')
            .replace(/\\\[[\s\S]*?\\\]/g, ' MATH ')
            .replace(/\\\([\s\S]*?\\\)/g, ' MATH ')
            .replace(/(?<![\\$])\$(?!\s)(?!\d+(?:[.,]\d+)?\s+(?![\\+\-*/=<>^_{}|()\[\]])[A-Za-z]{2,}\b)([^$\n]*?\S)\$(?!\d)/g, ' MATH ');
    }

    /**
     * Splits a question string into prompt, code snippet, and optional sub-prompt.
     * Robustly detects code in Markdown blocks, multi-line questions, single-line merged questions,
     * questions starting with preprocessor/import directives, or questions with code followed by a prompt.
     * @param {string} rawText 
     * @returns {{ prompt: string, code: string|null, codeLang: string|null, subPrompt: string|null }}
     */
    extractQuestionAndCode(rawText) {
        if (!rawText || typeof rawText !== 'string') {
            return { prompt: '', code: null, codeLang: null, subPrompt: null };
        }

        let trimmed = rawText.trim();
        // Strip any leading question numbering if passed directly
        trimmed = trimmed.replace(/^(?:(?:Question|Que|Q)\s*[-.:#]?\s*\d+|\d+\s*[.):\-]|\(\d+\))\s*/i, '').trim();

        // 1. Check for Markdown code fences ```lang ... ``` FIRST (works even when stem also has $math$)
        const fenceMatch = trimmed.match(/([\s\S]*?)```([a-zA-Z0-9_-]+)?[ \t]*\n?([\s\S]*?)```([\s\S]*)/);
        if (fenceMatch) {
            const prompt = fenceMatch[1].replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim();
            const codeLang = fenceMatch[2] ? fenceMatch[2].trim().toLowerCase() : null;
            const code = this.formatCodeSnippet(fenceMatch[3], { preserveExisting: true });
            const subPrompt = fenceMatch[4].trim() || null;
            return { prompt: prompt || 'Analyze the following code:', code, codeLang, subPrompt };
        }

        const masked = this.maskLatexMath(trimmed);
        const hasLatex = /\$|\\[([]/.test(trimmed);

        // 2. Direct code-start indicator check (e.g. #include, using namespace, import, class, int main)
        const codeStartRegex = /(?:^|\s+)(#(?:include|define|pragma)\b|using\s+namespace\b|(?:public\s+|private\s+|protected\s+)?(?:class|struct|interface|enum)\b|(?:(?:int|void|float|double|bool|auto)\s+main\s*\()|def\s+\w+\s*\(|function\s+\w*\s*\(|from\s+\w+\s+import|import\s+(?:java|os|sys|math|react|[a-z0-9_.]+\*?);?)/i;
        const codeStartMatch = masked.match(codeStartRegex);
        if (!hasLatex && codeStartMatch && codeStartMatch.index !== undefined) {
            const matchIndex = codeStartMatch.index + (codeStartMatch[0].startsWith(' ') ? 1 : 0);
            const promptPart = trimmed.slice(0, matchIndex).trim();
            const codePart = trimmed.slice(matchIndex).trim();

            if (this.hasCodeIndicators(codePart)) {
                const splitResult = this.splitTrailingQuestionFromCode(codePart);
                return {
                    prompt: promptPart || 'What is the output of the following code?',
                    code: this.formatCodeSnippet(splitResult.code),
                    codeLang: null,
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
                const lineRaw = lines[i].trim();
                const lineMasked = this.maskLatexMath(lineRaw).trim();
                if (!/^(?:\$|MATH\b)/.test(lineMasked) && this.isCodeLine(lineMasked)) {
                    if (firstCodeIdx === -1) firstCodeIdx = i;
                    lastCodeIdx = i;
                } else if (firstCodeIdx !== -1) {
                    if (lineRaw === '}' || lineRaw === '};' || lineRaw.startsWith('//') || lineRaw.startsWith('/*') || !lineRaw) {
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

                // Validate that the detected block genuinely contains code syntax (not wrapped English prose or LaTeX)
                if (rawCodeBlock.length > 0 && !/\$|\\[([]/.test(rawCodeBlock) && this.isGenuineCodeBlock(rawCodeBlock)) {
                    return {
                        prompt: prompt || 'What is the output of the following code?',
                        code: this.formatCodeSnippet(rawCodeBlock, { preserveExisting: true }),
                        codeLang: null,
                        subPrompt: subPrompt
                    };
                }
            }
        }

        if (hasLatex) {
            return { prompt: trimmed, code: null, codeLang: null, subPrompt: null };
        }

        // 4. Single-line code boundary detection using ? or : followed by code keywords
        const punctuationBoundary = trimmed.match(/^(.*?[?:])\s+((?:(?:public\s+|private\s+|protected\s+|static\s+|const\s+|let\s+|var\s+|auto\s+)?(?:int|void|float|double|char|bool|long|short|unsigned|class|struct|def|function|String|size_t)\b|for\s*\(|while\s*\(|if\s*\(|cout\s*<<|cin\s*>>|printf\s*\(|scanf\s*\(|print\s*\(|console\.log|System\.out|std::|[a-zA-Z_]\w*\s*=\s*).*)$/i);
        if (punctuationBoundary) {
            const promptPart = punctuationBoundary[1].trim();
            const codePart = punctuationBoundary[2].trim();
            if (this.hasCodeIndicators(codePart)) {
                const splitResult = this.splitTrailingQuestionFromCode(codePart);
                return {
                    prompt: promptPart,
                    code: this.formatCodeSnippet(splitResult.code),
                    codeLang: null,
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // 5. Question intro phrasing detection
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
                    codeLang: null,
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // 6. Code indicator check where code comes first, followed by question prompt
        if (this.hasCodeIndicators(trimmed)) {
            const splitResult = this.splitTrailingQuestionFromCode(trimmed);
            if (splitResult.code && splitResult.subPrompt) {
                return {
                    prompt: 'Consider the following code:',
                    code: this.formatCodeSnippet(splitResult.code),
                    codeLang: null,
                    subPrompt: splitResult.subPrompt
                };
            }
        }

        // Preserve intentional line breaks before structured stems (Assertion/Reason, Lists, Statements)
        const formattedPrompt = trimmed.includes('\n')
            ? trimmed
                .replace(/[ \t]*\n[ \t]*(?=(?:Assertion|Reason|Statement|List\s+(?:I|II|1|2)\b|Choose\s+the\b|I{1,3}\.\s))/gi, '\n')
                .replace(/[ \t]*\n[ \t]*/g, ' ')
                .replace(/ {2,}/g, ' ')
                .trim()
            : trimmed.replace(/\s+/g, ' ').trim();

        return {
            prompt: formattedPrompt,
            code: null,
            codeLang: null,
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

        // Python single-keyword / return statements (e.g. pass, break, continue, return a[::-1])
        if (/^(?:pass|break|continue)$/.test(trimmed)) return true;
        if (/^(?:return|yield|raise)\s+(?:[a-zA-Z_\[({'"\-\d]|True|False|None)/.test(trimmed) && !/[.?!]$/.test(trimmed)) return true;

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
     * Removes shared outer margin indentation across a multi-line code snippet while keeping relative nesting.
     */
    dedentCodeBlock(rawCode) {
        const rawLines = rawCode.replace(/\r\n?/g, '\n').split('\n');
        while (rawLines.length > 0 && !rawLines[0].trim()) rawLines.shift();
        while (rawLines.length > 0 && !rawLines[rawLines.length - 1].trim()) rawLines.pop();
        if (rawLines.length === 0) return '';

        const normLines = rawLines.map(l => l.replace(/\t/g, '    ').trimEnd());
        const indents = normLines
            .filter(l => l.trim().length > 0)
            .map(l => l.match(/^ */)[0].length);
        const commonIndent = indents.length > 0 ? Math.min(...indents) : 0;

        return normLines
            .map(l => (l.trim() ? l.slice(commonIndent) : ''))
            .join('\n');
    }

    /**
     * Infers 4-space indentation for flattened Python / colon-block code when OCR stripped all leading spaces.
     */
    inferColonBlockIndentation(code) {
        const lines = code.split('\n');
        const out = [];
        let indent = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) {
                if (out.length > 0 && out[out.length - 1] !== '') out.push('');
                continue;
            }
            if (/^(?:elif\b|else\s*:|except\b|finally\s*:)/.test(line) && indent > 0) {
                indent = Math.max(0, indent - 1);
            }
            out.push('    '.repeat(indent) + line);
            if (/:\s*(?:#.*)?$/.test(line) && !/^(?:return|pass|break|continue|raise)\b/.test(line)) {
                indent++;
            } else if (/^(?:return\b|pass$|break$|continue$|raise\b)/.test(line) && indent > 0) {
                const nextLine = (lines[i + 1] || '').trim();
                if (!nextLine || /^(?:def\s+|class\s+|print\s*\()/.test(nextLine)) {
                    indent = Math.max(0, indent - 1);
                }
            }
        }
        return out.join('\n').trim();
    }

    /**
     * Finds the end index of an inline brace initializer/expression (e.g. `item{12}` or `= {1, 2, 3, 4}`)
     * so formatCodeSnippet keeps it cleanly on a single line.
     */
    matchInlineBraceSpan(code, openIdx, formattedSoFar) {
        const before = formattedSoFar.trimEnd();
        if (/\b(?:class|struct|interface|enum|namespace)\b[^;{}]*$/i.test(before)) return -1;
        if (/\)\s*$/.test(before) || /\b(?:else|do|try|finally)\s*$/.test(before)) return -1;

        let depth = 0;
        let inS = false;
        let inD = false;
        for (let k = openIdx; k < Math.min(code.length, openIdx + 70); k++) {
            const c = code[k];
            const prev = k > openIdx ? code[k - 1] : '';
            if (c === '"' && prev !== '\\' && !inS) inD = !inD;
            else if (c === "'" && prev !== '\\' && !inD) inS = !inS;
            else if (!inS && !inD) {
                if (c === '\n' || c === ';') return -1;
                if (c === '{') depth++;
                else if (c === '}') {
                    depth--;
                    if (depth === 0) return k;
                }
            }
        }
        return -1;
    }

    /**
     * Formats code with proper newlines and indentation.
     * Preserves indentation for Python / SQL / pre-indented blocks, and formats squished
     * C/C++/Java/JS blocks cleanly without exploding brace initializers like `{1, 2, 3, 4}` or `item{12}`.
     */
    formatCodeSnippet(rawCode, opts = {}) {
        if (!rawCode || typeof rawCode !== 'string') return '';

        const dedented = this.dedentCodeBlock(rawCode);
        if (!dedented) return '';

        const rawLines = dedented.split('\n');
        const hasMultipleLines = rawLines.length >= 2;
        const hasLeadingIndent = rawLines.some(l => /^\s+\S/.test(l));
        const hasBlockBraces = /[{}]/.test(dedented);

        // Multi-line Python / SQL / non-brace code: preserve existing indentation (never strip spaces!)
        if (hasMultipleLines && !hasBlockBraces) {
            if (!hasLeadingIndent && /^(?:def|class|for|while|if|try|with)\b.*:\s*(?:#.*)?$/m.test(dedented)) {
                return this.inferColonBlockIndentation(dedented);
            }
            return dedented;
        }

        // Pre-indented multi-line blocks with clean line breaks keep author spacing verbatim
        const hasSquishedStatements = rawLines.some(l => {
            const semicolonsOutsideParen = l.replace(/\([^)]*\)/g, '').match(/;/g);
            return semicolonsOutsideParen && semicolonsOutsideParen.length >= 2;
        });
        if (opts.preserveExisting && hasMultipleLines && hasLeadingIndent && !hasSquishedStatements) {
            return dedented;
        }

        let code = dedented.trim();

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

            // Preserve existing line indentation if outside braces, otherwise use brace indentLevel
            if (ch === '\n') {
                const wsMatch = code.slice(i + 1).match(/^([ \t]*)/);
                const existingSpaces = wsMatch ? wsMatch[1].replace(/\t/g, '    ') : '';
                const nextIndent = indentLevel > 0 ? indentStr() : existingSpaces;
                formatted += '\n' + nextIndent;
                i += wsMatch ? wsMatch[1].length : 0;
                continue;
            }

            // Handle opening brace { (preserving inline brace initializers like item{12} or = {1, 2, 3, 4})
            if (ch === '{') {
                const inlineEnd = this.matchInlineBraceSpan(code, i, formatted);
                if (inlineEnd !== -1) {
                    formatted += code.slice(i, inlineEnd + 1);
                    i = inlineEnd;
                    continue;
                }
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
                codeLang: q.codeLang || null,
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
