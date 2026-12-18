/**
 * QuizView - Interactive Application Logic
 * Pure client-side PDF extraction, state management, and quiz interactions
 */

(function () {
    'use strict';

    // State Variables
    let currentQuestions = [];
    let currentQuestionIndex = 0;
    let quizState = {}; // { [index]: { solved: boolean, attempts: string[], firstTryCorrect: boolean, selectedAnswer: string, flagged: boolean } }
    let rawPdfText = '';
    let wrongOptionTimer = null;
    let currentlyRedButton = null;
    let revealFrame = null;
    let editorOpener = null;

    // Test Zone (Exam Mode) State
    let selectedModeOnUpload = 'practice'; // 'practice' | 'exam'
    let quizMode = 'practice';             // 'practice' | 'exam'
    let examDurationMinutes = 15;          // 0 = Unlimited
    let examRemainingSeconds = 0;
    let examElapsedSeconds = 0;
    let examTimerInterval = null;
    let examSubmitted = false;
    let examTimeExpired = false;

    const scrollBehavior = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

    // Initialize PDF.js worker safely with cross-origin Blob fallback for GitHub Pages
    if (typeof pdfjsLib !== 'undefined') {
        try {
            const workerBlob = new Blob(
                [`importScripts('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js');`],
                { type: 'application/javascript' }
            );
            pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(workerBlob));
        } catch (e) {
            pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
        }
    }

    const parser = new MCQParser();

    // DOM Elements
    const elements = {
        // Views
        uploadView: document.getElementById('uploadView'),
        quizView: document.getElementById('quizView'),
        resultsView: document.getElementById('resultsView'),

        // Upload zone & Mode Switcher
        modePracticeBtn: document.getElementById('modePracticeBtn'),
        modeExamBtn: document.getElementById('modeExamBtn'),
        examSetupPanel: document.getElementById('examSetupPanel'),
        customTimerMinutes: document.getElementById('customTimerMinutes'),
        examLoadedActions: document.getElementById('examLoadedActions'),
        startExamLoadedBtn: document.getElementById('startExamLoadedBtn'),
        dropzone: document.getElementById('dropzone'),
        dropzoneTitle: document.getElementById('dropzoneTitle'),
        dropzoneSubtitle: document.getElementById('dropzoneSubtitle'),
        browseBtnText: document.getElementById('browseBtnText'),
        pdfFileInput: document.getElementById('pdfFileInput'),
        browseBtn: document.getElementById('browseBtn'),
        loadingBox: document.getElementById('loadingBox'),
        loadingText: document.getElementById('loadingText'),
        sampleQuizBtn: document.getElementById('sampleQuizBtn'),
        downloadSamplePdfBtn: document.getElementById('downloadSamplePdfBtn'),

        // Top Header
        headerTestZoneBtn: document.getElementById('headerTestZoneBtn'),
        headerUploadBtn: document.getElementById('headerUploadBtn'),
        headerEditorBtn: document.getElementById('headerEditorBtn'),
        logoBtn: document.getElementById('logoBtn'),

        // Quiz Viewport
        progressCounter: document.getElementById('progressCounter'),
        scoreBadgeText: document.getElementById('scoreBadgeText'),
        examTimerBadge: document.getElementById('examTimerBadge'),
        examTimerText: document.getElementById('examTimerText'),
        submitExamBtn: document.getElementById('submitExamBtn'),
        progressBarFill: document.getElementById('progressBarFill'),
        questionNavStrip: document.getElementById('questionNavStrip'),
        questionText: document.getElementById('questionText'),
        questionCodeCard: document.getElementById('questionCodeCard'),
        questionCodeContent: document.getElementById('questionCodeContent'),
        questionSubPrompt: document.getElementById('questionSubPrompt'),
        copyCodeBtn: document.getElementById('copyCodeBtn'),
        copyCodeText: document.getElementById('copyCodeText'),
        optionsContainer: document.getElementById('optionsContainer'),
        examQuestionTools: document.getElementById('examQuestionTools'),
        flagQuestionBtn: document.getElementById('flagQuestionBtn'),
        clearAnswerBtn: document.getElementById('clearAnswerBtn'),
        explanationBox: document.getElementById('explanationBox'),
        explanationContent: document.getElementById('explanationContent'),
        prevQuestionBtn: document.getElementById('prevQuestionBtn'),
        nextQuestionBtn: document.getElementById('nextQuestionBtn'),

        // Results Viewport
        resultsTitle: document.getElementById('resultsTitle'),
        resultsSubtitle: document.getElementById('resultsSubtitle'),
        resultsStatsGrid: document.getElementById('resultsStatsGrid'),
        scorePercent: document.getElementById('scorePercent'),
        scoreCircleProgress: document.getElementById('scoreCircleProgress'),
        statTotalQ: document.getElementById('statTotalQ'),
        statTotalLabel: document.getElementById('statTotalLabel'),
        statCorrect: document.getElementById('statCorrect'),
        statCorrectLabel: document.getElementById('statCorrectLabel'),
        statAccuracy: document.getElementById('statAccuracy'),
        statAccuracyLabel: document.getElementById('statAccuracyLabel'),
        statTimeBox: document.getElementById('statTimeBox'),
        statTimeTaken: document.getElementById('statTimeTaken'),
        reviewList: document.getElementById('reviewList'),
        restartQuizBtn: document.getElementById('restartQuizBtn'),
        restartQuizLabel: document.getElementById('restartQuizLabel'),
        retryMissedBtn: document.getElementById('retryMissedBtn'),
        retryMissedLabel: document.getElementById('retryMissedLabel'),
        switchToPracticeBtn: document.getElementById('switchToPracticeBtn'),
        resultsUploadBtn: document.getElementById('resultsUploadBtn'),

        // Submit Exam Modal
        submitExamModal: document.getElementById('submitExamModal'),
        closeSubmitExamBtn: document.getElementById('closeSubmitExamBtn'),
        cancelSubmitExamBtn: document.getElementById('cancelSubmitExamBtn'),
        confirmSubmitExamBtn: document.getElementById('confirmSubmitExamBtn'),
        submitExamSummaryText: document.getElementById('submitExamSummaryText'),
        submitAnsweredCount: document.getElementById('submitAnsweredCount'),
        submitUnansweredCount: document.getElementById('submitUnansweredCount'),
        submitFlaggedCount: document.getElementById('submitFlaggedCount'),

        // Editor Modal
        editorModal: document.getElementById('editorModal'),
        closeEditorBtn: document.getElementById('closeEditorBtn'),
        saveEditorBtn: document.getElementById('saveEditorBtn'),
        editorContainer: document.getElementById('editorContainer'),
        addQuestionBtn: document.getElementById('addQuestionBtn'),

        // Toast
        toast: document.getElementById('toast'),
        toastText: document.getElementById('toastText')
    };

    // ==========================================================================
    // Event Listeners Initialization
    // ==========================================================================
    function init() {
        setupUploadEvents();
        setupTestZoneSetupEvents();
        setupQuizControls();
        setupSubmitExamModal();
        setupResultsControls();
        setupEditorEvents();
        setupKeyboardNavigation();
        document.getElementById('backToQuestionBtn').addEventListener('click', () => {
            elements.questionText.focus({ preventScroll: true });
            elements.questionText.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
        });
        const resume = document.getElementById('resumeQuizBtn');
        try {
            const saved = JSON.parse(localStorage.getItem('quizview.questions') || 'null');
            if (Array.isArray(saved) && saved.length && saved.every(q => typeof q.question === 'string' &&
                typeof q.correctAnswer === 'string' && Array.isArray(q.options) && q.options.length >= 2 &&
                q.options.every(o => typeof o.key === 'string' && typeof o.text === 'string'))) {
                resume.hidden = false;
                resume.addEventListener('click', () => { startQuizWithQuestions(saved, selectedModeOnUpload); resume.hidden = true; });
            }
        } catch (_) { /* Browser storage may be disabled. The quiz still works. */ }

        // Check if there is sample data available
        if (elements.sampleQuizBtn) {
            elements.sampleQuizBtn.addEventListener('click', loadSampleQuiz);
        }

        if (elements.downloadSamplePdfBtn) {
            elements.downloadSamplePdfBtn.addEventListener('click', generateAndDownloadSamplePdf);
        }

        // Header actions
        if (elements.headerTestZoneBtn) {
            elements.headerTestZoneBtn.addEventListener('click', () => {
                setUploadMode('exam');
                switchView('upload');
            });
        }
        if (elements.headerUploadBtn) {
            elements.headerUploadBtn.addEventListener('click', () => switchView('upload'));
        }
        if (elements.logoBtn) {
            elements.logoBtn.addEventListener('click', () => switchView('upload'));
        }
        if (elements.headerEditorBtn) {
            elements.headerEditorBtn.addEventListener('click', openEditorModal);
        }

        // Copy code button handler
        if (elements.copyCodeBtn) {
            elements.copyCodeBtn.addEventListener('click', () => {
                const codeToCopy = elements.questionCodeContent ? elements.questionCodeContent.textContent : '';
                if (!codeToCopy) return;

                const onCopied = () => {
                    elements.copyCodeText.textContent = 'Copied! ✓';
                    setTimeout(() => {
                        elements.copyCodeText.textContent = 'Copy';
                    }, 2000);
                };

                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(codeToCopy).then(onCopied).catch(() => {
                        fallbackCopy(codeToCopy, onCopied);
                    });
                } else {
                    fallbackCopy(codeToCopy, onCopied);
                }
            });
        }
    }

    function fallbackCopy(text, callback) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
            document.execCommand('copy');
            if (callback) callback();
        } catch (e) {
            console.error('Copy failed', e);
        }
        document.body.removeChild(ta);
    }

    // ==========================================================================
    // Test Zone Setup (Mode Switcher & Timer Selection)
    // ==========================================================================
    function setupTestZoneSetupEvents() {
        if (elements.modePracticeBtn) {
            elements.modePracticeBtn.addEventListener('click', () => setUploadMode('practice'));
        }
        if (elements.modeExamBtn) {
            elements.modeExamBtn.addEventListener('click', () => setUploadMode('exam'));
        }

        const presetBtns = document.querySelectorAll('.timer-preset-btn');
        presetBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const mins = parseInt(btn.dataset.minutes, 10);
                setExamDuration(mins, false);
            });
        });

        if (elements.customTimerMinutes) {
            elements.customTimerMinutes.addEventListener('input', () => {
                const rawVal = parseInt(elements.customTimerMinutes.value, 10);
                if (!Number.isNaN(rawVal) && rawVal > 0) {
                    const clamped = Math.min(360, Math.max(1, rawVal));
                    setExamDuration(clamped, true);
                }
            });
        }

        if (elements.startExamLoadedBtn) {
            elements.startExamLoadedBtn.addEventListener('click', () => {
                if (currentQuestions && currentQuestions.length > 0) {
                    startQuizWithQuestions(currentQuestions, 'exam');
                }
            });
        }
    }

    function setUploadMode(mode) {
        selectedModeOnUpload = mode === 'exam' ? 'exam' : 'practice';
        const isExam = selectedModeOnUpload === 'exam';

        if (elements.modePracticeBtn) {
            elements.modePracticeBtn.classList.toggle('active', !isExam);
            elements.modePracticeBtn.setAttribute('aria-selected', String(!isExam));
        }
        if (elements.modeExamBtn) {
            elements.modeExamBtn.classList.toggle('active', isExam);
            elements.modeExamBtn.setAttribute('aria-selected', String(isExam));
        }
        if (elements.examSetupPanel) {
            elements.examSetupPanel.hidden = !isExam;
        }

        // Update upload prompt copy & sample button text
        if (elements.dropzoneTitle) {
            elements.dropzoneTitle.textContent = isExam
                ? 'Upload your Exam PDF to start Test Zone'
                : 'Drag & drop your PDF file here';
        }
        if (elements.browseBtnText) {
            elements.browseBtnText.textContent = isExam ? 'Upload Exam PDF' : 'Browse PDF File';
        }
        if (elements.sampleQuizBtn) {
            elements.sampleQuizBtn.querySelector('span').textContent = isExam
                ? '⏱️ Try Sample Exam'
                : '⚡ Try Sample Quiz';
        }

        updateLoadedExamShortcut();
    }

    function updateLoadedExamShortcut() {
        if (!elements.examLoadedActions || !elements.startExamLoadedBtn) return;
        const canLaunchLoaded = selectedModeOnUpload === 'exam' && currentQuestions && currentQuestions.length > 0;
        elements.examLoadedActions.hidden = !canLaunchLoaded;
        if (canLaunchLoaded) {
            const label = examDurationMinutes === 0 ? 'Unlimited' : `${examDurationMinutes} min`;
            elements.startExamLoadedBtn.textContent = `Start Test Zone (${currentQuestions.length} Qs • ${label})`;
        }
    }

    function setExamDuration(minutes, fromCustomInput) {
        examDurationMinutes = minutes;

        const presetBtns = document.querySelectorAll('.timer-preset-btn');
        presetBtns.forEach(btn => {
            const btnMins = parseInt(btn.dataset.minutes, 10);
            btn.classList.toggle('active', !fromCustomInput && btnMins === minutes);
        });

        if (elements.customTimerMinutes) {
            const customWrap = elements.customTimerMinutes.closest('.custom-timer-wrap');
            if (fromCustomInput) {
                if (customWrap) customWrap.classList.add('active');
            } else {
                elements.customTimerMinutes.value = '';
                if (customWrap) customWrap.classList.remove('active');
            }
        }

        updateLoadedExamShortcut();
    }

    // ==========================================================================
    // View Switching
    // ==========================================================================
    function switchView(viewName) {
        elements.uploadView.classList.remove('active');
        elements.quizView.classList.remove('active');
        elements.resultsView.classList.remove('active');

        if (viewName === 'upload') {
            stopExamTimer();
            elements.uploadView.classList.add('active');
            elements.headerEditorBtn.style.display = 'none';
            updateLoadedExamShortcut();
        } else if (viewName === 'quiz') {
            elements.quizView.classList.add('active');
            elements.headerEditorBtn.style.display = (quizMode === 'exam' && !examSubmitted) ? 'none' : 'inline-flex';
        } else if (viewName === 'results') {
            stopExamTimer();
            elements.resultsView.classList.add('active');
            elements.headerEditorBtn.style.display = 'inline-flex';
        }
        window.scrollTo({ top: 0, behavior: scrollBehavior() });
    }

    // ==========================================================================
    // Upload & Drag-and-Drop Handling
    // ==========================================================================
    function setupUploadEvents() {
        const dropzone = elements.dropzone;
        const fileInput = elements.pdfFileInput;

        elements.browseBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            fileInput.click();
        });

        dropzone.addEventListener('click', () => {
            fileInput.click();
        });

        // Drag and drop handlers
        ['dragenter', 'dragover'].forEach(eventName => {
            dropzone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.classList.add('dragover');
            });
        });

        ['dragleave', 'drop'].forEach(eventName => {
            dropzone.addEventListener(eventName, (e) => {
                e.preventDefault();
                e.stopPropagation();
                dropzone.classList.remove('dragover');
            });
        });

        dropzone.addEventListener('drop', (e) => {
            const files = e.dataTransfer.files;
            if (files && files.length > 0) {
                handleFileSelection(files[0]);
            }
        });

        fileInput.addEventListener('change', (e) => {
            if (e.target.files && e.target.files.length > 0) {
                handleFileSelection(e.target.files[0]);
            }
        });
    }

    function handleFileSelection(file) {
        if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
            showToast('Please select a valid PDF file (.pdf)');
            return;
        }

        showLoading(true, `Reading "${file.name}"...`);

        const reader = new FileReader();
        reader.onload = async function (e) {
            try {
                const typedarray = new Uint8Array(e.target.result);
                await extractAndProcessPdf(typedarray);
            } catch (err) {
                console.error('PDF parsing error:', err);
                showLoading(false);
                showToast('Failed to parse PDF: ' + (err.message || 'Unknown error'));
            }
        };

        reader.onerror = function () {
            showLoading(false);
            showToast('Error reading the selected file.');
        };

        reader.readAsArrayBuffer(file);
    }

    // ==========================================================================
    // PDF.js Text Extraction
    // ==========================================================================
    async function extractAndProcessPdf(pdfData) {
        if (typeof pdfjsLib === 'undefined') {
            throw new Error('PDF.js library could not be loaded. Check your internet connection.');
        }

        showLoading(true, 'Opening PDF document...');
        const loadingTask = pdfjsLib.getDocument({ data: pdfData });
        const pdf = await loadingTask.promise;
        const totalPages = pdf.numPages;

        const pagesData = [];

        for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
            showLoading(true, `Extracting text from page ${pageNum} of ${totalPages}...`);
            const page = await pdf.getPage(pageNum);
            const viewport = page.getViewport({ scale: 1 });
            // Keep normalizeWhitespace: false so literal leading indentation spaces in PDFs are preserved
            const textContent = await page.getTextContent({ normalizeWhitespace: false });
            pagesData.push({
                pageWidth: viewport.width,
                tokens: extractPdfTokens(textContent.items)
            });
        }

        // Remove repeating running headers/footers at page top/bottom margins BEFORE 2-column splitting
        stripRepeatingPageBands(pagesData);

        const pagesLines = pagesData
            .map(p => reconstructPdfPageLines(p.tokens, p.pageWidth))
            .filter(lines => lines.length > 0);

        const cleanedPages = stripRepeatingHeadersFooters(pagesLines);
        const accumulatedText = cleanedPages.map(lines => lines.join('\n')).join('\n\n');

        rawPdfText = accumulatedText;
        showLoading(true, 'Detecting and structuring MCQs...');

        // Parse questions
        const extractedQuestions = parser.parse(accumulatedText);

        showLoading(false);

        if (!extractedQuestions || extractedQuestions.length === 0) {
            alert('No multiple-choice questions were detected in this PDF.\n\nTips:\n- Ensure the PDF contains selectable text (not scanned images).\n- Questions should have standard numbering (e.g. 1. or Q1) and option labels (A, B, C, D).\n\nYou can also click "Try Sample Quiz" to test the quiz interface!');
            return;
        }

        // Check if answers were automatically defaulted
        const autoAssignedCount = extractedQuestions.filter(q => q.answerAutoAssigned).length;
        if (autoAssignedCount > 0) {
            showToast(`${extractedQuestions.length} MCQs loaded! (Note: ${autoAssignedCount} questions had no answer key in PDF; review answers in Editor if needed)`);
        } else {
            showToast(`Successfully extracted ${extractedQuestions.length} questions!`);
        }

        startQuizWithQuestions(extractedQuestions, selectedModeOnUpload);
    }

    function extractPdfTokens(rawItems) {
        if (!rawItems || rawItems.length === 0) return [];
        const tokens = [];
        for (let i = 0; i < rawItems.length; i++) {
            const item = rawItems[i];
            if (!item || typeof item.str !== 'string' || item.str.length === 0) continue;

            const tr = item.transform || [10, 0, 0, 10, 0, 0];
            const fontSize = Math.max(6, Math.hypot(tr[0], tr[1]) || item.height || 10);
            const x = tr[4];
            const y = tr[5];
            const width = (typeof item.width === 'number' && item.width >= 0) ? item.width : (item.str.length * fontSize * 0.5);

            tokens.push({ str: item.str, x, y, width, fontSize });
        }
        return tokens;
    }

    function groupTokensIntoRows(tokens) {
        if (!tokens || tokens.length === 0) return [];
        const sorted = tokens.slice().sort((a, b) => b.y - a.y || a.x - b.x);
        const rows = [];

        for (let i = 0; i < sorted.length; i++) {
            const tok = sorted[i];
            const tol = Math.max(3, tok.fontSize * 0.45);
            const lastRow = rows[rows.length - 1];

            if (lastRow && Math.abs(tok.y - lastRow.y) <= tol) {
                lastRow.items.push(tok);
                lastRow.y = (lastRow.y * (lastRow.items.length - 1) + tok.y) / lastRow.items.length;
                lastRow.fontSize = Math.max(lastRow.fontSize, tok.fontSize);
            } else {
                rows.push({ y: tok.y, fontSize: tok.fontSize, items: [tok] });
            }
        }

        rows.forEach(row => row.items.sort((a, b) => a.x - b.x));
        return rows;
    }

    function stripRepeatingPageBands(pagesData) {
        if (!pagesData || pagesData.length < 3) return;

        const normalizeEdge = s => s.replace(/\b\d+\b/g, '#').trim();
        const guardRegex = /^(?:Question\s+\d+\b|Q?\d+\s*[:.)]|[(\[]?[A-F][.)\]]\s|Ans\b|[{}();]+$)/i;
        const topCounts = {};
        const bottomCounts = {};

        const pageEdges = pagesData.map(p => {
            const rows = groupTokensIntoRows(p.tokens).filter(r => joinRowTokens(r.items).trim().length > 0);
            if (rows.length < 3) return null;
            const topRow = rows[0];
            const bottomRow = rows[rows.length - 1];
            const topText = joinRowTokens(topRow.items).trim();
            const bottomText = joinRowTokens(bottomRow.items).trim();

            const topKey = (topText.length <= 110 && !guardRegex.test(topText)) ? normalizeEdge(topText) : null;
            const bottomKey = (bottomText.length <= 110 && !guardRegex.test(bottomText)) ? normalizeEdge(bottomText) : null;

            if (topKey) topCounts[topKey] = (topCounts[topKey] || 0) + 1;
            if (bottomKey) bottomCounts[bottomKey] = (bottomCounts[bottomKey] || 0) + 1;

            return { topRow, bottomRow, topKey, bottomKey };
        });

        const threshold = 3;
        const repeatedTop = new Set(Object.keys(topCounts).filter(k => topCounts[k] >= threshold));
        const repeatedBottom = new Set(Object.keys(bottomCounts).filter(k => bottomCounts[k] >= threshold));

        if (repeatedTop.size === 0 && repeatedBottom.size === 0) return;

        pagesData.forEach((p, idx) => {
            const info = pageEdges[idx];
            if (!info) return;
            const stripTop = info.topKey && repeatedTop.has(info.topKey);
            const stripBottom = info.bottomKey && repeatedBottom.has(info.bottomKey);
            if (!stripTop && !stripBottom) return;

            const topTol = Math.max(4, info.topRow.fontSize * 0.6);
            const botTol = Math.max(4, info.bottomRow.fontSize * 0.6);
            p.tokens = p.tokens.filter(t => {
                if (stripTop && Math.abs(t.y - info.topRow.y) <= topTol) return false;
                if (stripBottom && Math.abs(t.y - info.bottomRow.y) <= botTol) return false;
                return true;
            });
        });
    }

    /**
     * Reconstructs reading-order text lines from PDF.js tokens.
     * Uses transitive Y clustering, indentation recovery, gap-aware spacing,
     * and automatic 2-column detection.
     */
    function reconstructPdfPageLines(tokens, pageWidth) {
        if (!tokens || tokens.length === 0) return [];

        const splitX = detectTwoColumnSplit(tokens, pageWidth);
        if (splitX !== null) {
            const leftTokens = tokens.filter(t => (t.x + t.width * 0.5) < splitX);
            const rightTokens = tokens.filter(t => (t.x + t.width * 0.5) >= splitX);
            return [
                ...clusterTokensIntoLines(leftTokens),
                '',
                ...clusterTokensIntoLines(rightTokens)
            ];
        }

        return clusterTokensIntoLines(tokens);
    }

    function clusterTokensIntoLines(tokens) {
        if (!tokens || tokens.length === 0) return [];

        const rows = groupTokensIntoRows(tokens);
        const nonEmptyRows = rows.filter(r => joinRowTokens(r.items).trim().length > 0);
        if (nonEmptyRows.length === 0) return [];

        // Baseline left margin for relative X-offset indentation recovery (important for Python / nested code)
        const leftCandidates = nonEmptyRows
            .map(r => {
                const firstNonSpace = r.items.find(it => it.str.trim().length > 0);
                return firstNonSpace ? firstNonSpace.x : r.items[0].x;
            })
            .filter(x => Number.isFinite(x));
        const baseX = leftCandidates.length > 0 ? Math.min(...leftCandidates) : 0;

        const lines = [];
        for (let r = 0; r < nonEmptyRows.length; r++) {
            const row = nonEmptyRows[r];
            let lineText = joinRowTokens(row.items).trimEnd();
            if (!lineText.trim()) continue;

            // Recover relative horizontal indentation when PDF encoded indents via X-coordinates
            if (!/^\s/.test(lineText)) {
                const dx = row.items[0].x - baseX;
                if (dx > row.fontSize * 0.55) {
                    const spaceW = Math.max(3.5, row.fontSize * 0.48);
                    const indentSpaces = Math.min(28, Math.max(1, Math.round(dx / spaceW)));
                    lineText = ' '.repeat(indentSpaces) + lineText;
                }
            }

            if (r > 0) {
                const prevRow = nonEmptyRows[r - 1];
                const yGap = prevRow.y - row.y;
                if (yGap > Math.max(row.fontSize, prevRow.fontSize) * 1.85) {
                    lines.push('');
                }
            }
            lines.push(lineText);
        }

        return lines;
    }

    function joinRowTokens(items) {
        if (!items || items.length === 0) return '';
        const normStr = s => s.replace(/[\u00A0\u2007\u202F]/g, ' ').replace(/\t/g, '    ');
        let out = normStr(items[0].str);
        let prevEnd = items[0].x + items[0].width;
        let prevFs = items[0].fontSize;

        for (let i = 1; i < items.length; i++) {
            const curr = items[i];
            const currStr = normStr(curr.str);
            const fs = Math.max(prevFs, curr.fontSize, 8);
            const gap = curr.x - prevEnd;

            if (out.endsWith(' ') || currStr.startsWith(' ')) {
                if (gap > fs * 1.3 && !out.endsWith('   ')) {
                    out += '  ' + currStr;
                } else {
                    out += currStr;
                }
            } else if (gap > fs * 1.25) {
                // Wide horizontal gap (e.g. side-by-side options "A) Foo   B) Bar")
                out += '   ' + currStr;
            } else if (gap > fs * 0.14) {
                out += ' ' + currStr;
            } else {
                // Same word/token split across PDF glyphs (e.g. "1" + ".", "A" + ")", "prin" + "tf")
                out += currStr;
            }

            prevEnd = Math.max(prevEnd, curr.x + curr.width);
            prevFs = curr.fontSize;
        }
        return out;
    }

    function detectTwoColumnSplit(tokens, pageWidth) {
        if (!pageWidth || pageWidth < 360 || tokens.length < 20) return null;

        const midX = pageWidth * 0.5;
        const gutterMin = pageWidth * 0.42;
        const gutterMax = pageWidth * 0.58;

        // Find if any tokens span solidly across the middle gutter
        let crossingCount = 0;
        let leftRows = new Set();
        let rightRows = new Set();

        for (let i = 0; i < tokens.length; i++) {
            const t = tokens[i];
            if (!t.str.trim()) continue;
            const startX = t.x;
            const endX = t.x + t.width;

            if (startX < gutterMin && endX > gutterMax) {
                crossingCount++;
            } else {
                const rowBucket = Math.round(t.y / 8);
                if (endX <= midX + 8) leftRows.add(rowBucket);
                else if (startX >= midX - 8) rightRows.add(rowBucket);
            }
        }

        if (crossingCount > 2) return null;

        let sharedRows = 0;
        leftRows.forEach(r => {
            if (rightRows.has(r)) sharedRows++;
        });

        // Require substantial dual-column text blocks rather than a single 2-option row
        if (leftRows.size >= 8 && rightRows.size >= 8 && sharedRows >= 6) {
            return midX;
        }
        return null;
    }

    function stripRepeatingHeadersFooters(pagesLines) {
        if (!pagesLines || pagesLines.length < 3) return pagesLines;

        const totalPages = pagesLines.length;
        const topCounts = {};
        const bottomCounts = {};
        const normalizeHeaderFooter = s => s.replace(/\b\d+\b/g, '#');
        const contentGuardRegex = /^(?:Question\s+\d+\b|Q?\d+\s*[:.)]|[(\[]?[A-F][.)\]]\s|Ans\b|[{}();]+$)/i;

        pagesLines.forEach(lines => {
            const nonEmpty = lines.map(l => l.trim()).filter(Boolean);
            if (nonEmpty.length < 3) return;
            const first = nonEmpty[0];
            const last = nonEmpty[nonEmpty.length - 1];
            if (first.length < 110 && !contentGuardRegex.test(first)) {
                const key = normalizeHeaderFooter(first);
                topCounts[key] = (topCounts[key] || 0) + 1;
            }
            if (last.length < 110 && !contentGuardRegex.test(last)) {
                const key = normalizeHeaderFooter(last);
                bottomCounts[key] = (bottomCounts[key] || 0) + 1;
            }
        });

        const threshold = Math.min(4, Math.max(3, Math.ceil(totalPages * 0.4)));
        const repeatedTop = new Set(Object.keys(topCounts).filter(k => topCounts[k] >= threshold));
        const repeatedBottom = new Set(Object.keys(bottomCounts).filter(k => bottomCounts[k] >= threshold));

        if (repeatedTop.size === 0 && repeatedBottom.size === 0) return pagesLines;

        return pagesLines.map(lines => {
            const filtered = lines.slice();
            const firstIdx = filtered.findIndex(l => l.trim() !== '');
            if (firstIdx !== -1) {
                const firstTrim = filtered[firstIdx].trim();
                if (!contentGuardRegex.test(firstTrim) && repeatedTop.has(normalizeHeaderFooter(firstTrim))) {
                    filtered[firstIdx] = '';
                }
            }
            for (let i = filtered.length - 1; i >= 0; i--) {
                if (filtered[i].trim() !== '') {
                    const lastTrim = filtered[i].trim();
                    if (!contentGuardRegex.test(lastTrim) && repeatedBottom.has(normalizeHeaderFooter(lastTrim))) {
                        filtered[i] = '';
                    }
                    break;
                }
            }
            return filtered;
        });
    }

    function showLoading(show, text = 'Processing...') {
        if (show) {
            elements.loadingBox.classList.add('active');
            elements.loadingText.textContent = text;
        } else {
            elements.loadingBox.classList.remove('active');
        }
    }

    // ==========================================================================
    // Sample Quiz Loader
    // ==========================================================================
    function loadSampleQuiz() {
        if (window.SAMPLE_QUIZ && window.SAMPLE_QUIZ.length > 0) {
            startQuizWithQuestions(window.SAMPLE_QUIZ, selectedModeOnUpload);
            const modeLabel = selectedModeOnUpload === 'exam'
                ? (examDurationMinutes === 0 ? 'Test Zone (Unlimited)' : `Test Zone (${examDurationMinutes} min)`)
                : 'Practice Mode';
            showToast(`Loaded ${window.SAMPLE_QUIZ.length} sample questions in ${modeLabel}!`);
        } else {
            showToast('Sample quiz data not found.');
        }
    }

    // ==========================================================================
    // Quiz State & Rendering (Practice Mode + Test Zone Exam Mode)
    // ==========================================================================
    function startQuizWithQuestions(questions, mode = selectedModeOnUpload) {
        stopExamTimer();
        quizMode = mode === 'exam' ? 'exam' : 'practice';
        examSubmitted = false;
        examTimeExpired = false;
        examElapsedSeconds = 0;
        examRemainingSeconds = examDurationMinutes > 0 ? examDurationMinutes * 60 : 0;

        currentQuestions = JSON.parse(JSON.stringify(questions)); // Deep clone
        currentQuestionIndex = 0;
        quizState = {};

        // Initialize state for each question
        currentQuestions.forEach((q, idx) => {
            quizState[idx] = {
                solved: false,
                attempts: [],
                firstTryCorrect: false,
                selectedAnswer: null,
                flagged: false
            };
        });

        configureQuizModeUI();
        renderQuestionNavStrip();
        renderCurrentQuestion();
        switchView('quiz');

        if (quizMode === 'exam') {
            startExamTimer();
        }
    }

    function configureQuizModeUI() {
        const isExam = quizMode === 'exam';
        elements.quizView.classList.toggle('exam-mode', isExam);

        if (elements.examTimerBadge) elements.examTimerBadge.hidden = !isExam;
        if (elements.submitExamBtn) elements.submitExamBtn.hidden = !isExam;
        if (elements.examQuestionTools) elements.examQuestionTools.hidden = !isExam;

        if (isExam) {
            updateExamTimerDisplay();
        }
    }

    function formatDuration(totalSeconds) {
        const sec = Math.max(0, Math.floor(totalSeconds));
        const hrs = Math.floor(sec / 3600);
        const mins = Math.floor((sec % 3600) / 60);
        const remSec = sec % 60;
        const mm = String(mins).padStart(2, '0');
        const ss = String(remSec).padStart(2, '0');
        return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
    }

    function startExamTimer() {
        stopExamTimer();
        updateExamTimerDisplay();

        examTimerInterval = setInterval(() => {
            if (examSubmitted) {
                stopExamTimer();
                return;
            }

            examElapsedSeconds += 1;

            if (examDurationMinutes > 0) {
                examRemainingSeconds = Math.max(0, examRemainingSeconds - 1);
                updateExamTimerDisplay();

                if (examRemainingSeconds === 0) {
                    stopExamTimer();
                    submitExam(true);
                }
            } else {
                updateExamTimerDisplay();
            }
        }, 1000);
    }

    function stopExamTimer() {
        if (examTimerInterval) {
            clearInterval(examTimerInterval);
            examTimerInterval = null;
        }
    }

    function updateExamTimerDisplay() {
        if (!elements.examTimerBadge || !elements.examTimerText) return;

        elements.examTimerBadge.classList.remove('timer-unlimited', 'timer-warning', 'timer-critical');

        if (examDurationMinutes === 0) {
            elements.examTimerBadge.classList.add('timer-unlimited');
            elements.examTimerText.textContent = `∞ Unlimited • ${formatDuration(examElapsedSeconds)}`;
            return;
        }

        elements.examTimerText.textContent = formatDuration(examRemainingSeconds);
        const totalAllocated = examDurationMinutes * 60;
        if (examRemainingSeconds <= 30) {
            elements.examTimerBadge.classList.add('timer-critical');
        } else if (examRemainingSeconds <= 60 || examRemainingSeconds <= totalAllocated * 0.2) {
            elements.examTimerBadge.classList.add('timer-warning');
        }
    }

    function renderQuestionNavStrip() {
        elements.questionNavStrip.innerHTML = '';

        currentQuestions.forEach((q, idx) => {
            const pill = document.createElement('button');
            pill.className = 'q-nav-pill';
            pill.textContent = idx + 1;
            pill.title = `Go to Question ${idx + 1}`;
            pill.setAttribute('aria-label', `Question ${idx + 1}`);

            updatePillState(pill, idx);

            pill.addEventListener('click', () => {
                goToQuestion(idx);
            });

            elements.questionNavStrip.appendChild(pill);
        });
    }

    function updatePillState(pill, idx) {
        pill.classList.remove('active', 'solved', 'has-attempts', 'exam-answered', 'exam-flagged');
        const state = quizState[idx];

        if (idx === currentQuestionIndex) {
            pill.classList.add('active');
        }

        if (quizMode === 'exam') {
            if (state.selectedAnswer) {
                pill.classList.add('exam-answered');
            }
            if (state.flagged) {
                pill.classList.add('exam-flagged');
            }
            return;
        }

        if (state.solved) {
            pill.classList.add('solved');
        } else if (state.attempts.length > 0) {
            pill.classList.add('has-attempts');
        }
    }

    function updateLiveStatusBadge() {
        const totalQ = currentQuestions.length;
        if (quizMode === 'exam') {
            const answeredCount = Object.values(quizState).filter(s => Boolean(s.selectedAnswer)).length;
            elements.scoreBadgeText.textContent = `${answeredCount} / ${totalQ} Answered`;
        } else {
            const solvedCount = Object.values(quizState).filter(s => s.solved).length;
            elements.scoreBadgeText.textContent = `${solvedCount} / ${totalQ} Solved`;
        }
    }

    function renderCurrentQuestion() {
        clearPreviousRedStates();
        cancelAnimationFrame(revealFrame);
        document.getElementById('answerFeedback').textContent = '';

        const q = currentQuestions[currentQuestionIndex];
        const state = quizState[currentQuestionIndex];

        // Update progress counter: "Question X of Y"
        const qNum = currentQuestionIndex + 1;
        const totalQ = currentQuestions.length;
        elements.progressCounter.textContent = `Question ${qNum} of ${totalQ}`;

        // Update progress bar
        const percent = Math.round((qNum / totalQ) * 100);
        elements.progressBarFill.style.width = `${percent}%`;

        // Update live score / answered badge
        updateLiveStatusBadge();

        // Update Nav strip pills
        const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
        pills.forEach((p, idx) => updatePillState(p, idx));

        // Scroll active pill into view
        if (pills[currentQuestionIndex]) {
            pills[currentQuestionIndex].scrollIntoView({ behavior: scrollBehavior(), inline: 'center', block: 'nearest' });
        }

        // Render question text & separate code segment if present
        const { promptText, codeText, codeLang, subPromptText } = analyzeQuestionContent(q);

        QuizContent.render(elements.questionText, `${q.number || qNum}. ${promptText}`);

        if (codeText && elements.questionCodeCard && elements.questionCodeContent) {
            elements.questionCodeCard.style.display = 'block';
            const badgeLabel = elements.questionCodeCard.querySelector('.code-badge span');
            if (badgeLabel) {
                badgeLabel.textContent = codeLang ? `${codeLang.toUpperCase()} Snippet` : 'Code Snippet';
            }
            elements.questionCodeContent.textContent = codeText;
            if (elements.copyCodeText) elements.copyCodeText.textContent = 'Copy';
        } else if (elements.questionCodeCard) {
            elements.questionCodeCard.style.display = 'none';
            if (elements.questionCodeContent) elements.questionCodeContent.textContent = '';
        }

        if (subPromptText && elements.questionSubPrompt) {
            elements.questionSubPrompt.style.display = 'block';
            QuizContent.render(elements.questionSubPrompt, subPromptText);
        } else if (elements.questionSubPrompt) {
            elements.questionSubPrompt.style.display = 'none';
            elements.questionSubPrompt.textContent = '';
        }

        // Render Options
        renderOptions(q, state);

        // Exam question tools (Flag & Clear)
        if (quizMode === 'exam') {
            if (elements.flagQuestionBtn) {
                elements.flagQuestionBtn.classList.toggle('flagged', Boolean(state.flagged));
                elements.flagQuestionBtn.querySelector('span').textContent = state.flagged ? '⚑ Flagged' : '⚑ Flag for Review';
            }
            if (elements.clearAnswerBtn) {
                elements.clearAnswerBtn.disabled = !state.selectedAnswer;
            }
        }

        // Render Explanation (Practice Mode only before submission)
        if (quizMode === 'practice' && state.solved) {
            elements.explanationBox.classList.add('visible');
            QuizContent.render(elements.explanationContent, q.explanation || `Option ${q.correctAnswer} is the correct answer.`);
            elements.nextQuestionBtn.classList.add('next-btn-pulse');
        } else {
            elements.explanationBox.classList.remove('visible');
            elements.explanationContent.textContent = '';
            elements.nextQuestionBtn.classList.remove('next-btn-pulse');
        }

        // Update navigation buttons
        elements.prevQuestionBtn.disabled = (currentQuestionIndex === 0);

        if (currentQuestionIndex === totalQ - 1) {
            const finalLabel = quizMode === 'exam' ? 'Submit Exam' : 'View Results';
            elements.nextQuestionBtn.innerHTML = `<span>${finalLabel}</span> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`;
        } else {
            elements.nextQuestionBtn.innerHTML = `<span>Next Question</span> <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`;
        }
    }

    /**
     * Clears any active red temporary state and resets timers.
     * Selecting another option removes the previous red state.
     */
    function clearPreviousRedStates() {
        if (wrongOptionTimer) {
            clearTimeout(wrongOptionTimer);
            wrongOptionTimer = null;
        }
        if (currentlyRedButton) {
            currentlyRedButton.classList.remove('wrong-temp');
            currentlyRedButton = null;
        }
        if (elements.optionsContainer) {
            const allBtns = elements.optionsContainer.querySelectorAll('.option-btn');
            allBtns.forEach(btn => btn.classList.remove('wrong-temp', 'attempted-wrong'));
        }
    }

    /**
     * Renders option buttons.
     * In Practice Mode: repeated selection, wrong turns red temporarily, correct turns green + explanation.
     * In Test Zone (Exam Mode): highlights chosen option without revealing correctness until submit.
     */
    function renderOptions(q, state) {
        elements.optionsContainer.innerHTML = '';

        q.options.forEach(opt => {
            const btn = document.createElement('button');
            btn.className = 'option-btn';
            btn.dataset.key = opt.key;

            const optKeyUpper = opt.key.toUpperCase();
            const isCorrect = (optKeyUpper === q.correctAnswer.toUpperCase());
            const isAlreadySolved = quizMode === 'practice' && state.solved;
            const isExamSelected = quizMode === 'exam' && state.selectedAnswer === optKeyUpper;

            if (quizMode === 'exam') {
                if (isExamSelected) {
                    btn.classList.add('exam-selected');
                }
            } else if (isAlreadySolved) {
                btn.classList.add('locked');
                if (isCorrect) {
                    btn.classList.add('correct');
                } else {
                    btn.classList.add('option-dimmed');
                }
            }

            const statusSymbol = quizMode === 'exam' ? '●' : (isCorrect ? '✓' : '✕');

            btn.innerHTML = `
                <span class="option-key">${escapeHtml(opt.key)}</span>
                <span class="option-text"></span>
                <span class="option-status-icon" aria-hidden="true">
                    ${statusSymbol}
                </span>
            `;

            QuizContent.render(btn.querySelector('.option-text'), opt.text);
            btn.setAttribute('aria-disabled', String(isAlreadySolved));
            if (quizMode === 'exam') {
                btn.setAttribute('aria-pressed', String(isExamSelected));
            }

            // Option selection click handler
            btn.addEventListener('click', () => {
                handleOptionClick(opt.key, btn);
            });

            elements.optionsContainer.appendChild(btn);
        });
    }

    /**
     * Handles user selecting an option in either Practice Mode or Exam Mode
     */
    function handleOptionClick(selectedKey, clickedBtn) {
        const q = currentQuestions[currentQuestionIndex];
        const state = quizState[currentQuestionIndex];
        const correctKey = q.correctAnswer.toUpperCase();
        selectedKey = selectedKey.toUpperCase();

        // TEST ZONE (EXAM MODE): Select option without revealing answer
        if (quizMode === 'exam') {
            if (examSubmitted) return;

            state.selectedAnswer = selectedKey;

            const allOptionBtns = elements.optionsContainer.querySelectorAll('.option-btn');
            allOptionBtns.forEach(btn => {
                const isSelected = btn === clickedBtn;
                btn.classList.toggle('exam-selected', isSelected);
                btn.setAttribute('aria-pressed', String(isSelected));
            });

            if (elements.clearAnswerBtn) {
                elements.clearAnswerBtn.disabled = false;
            }
            document.getElementById('answerFeedback').textContent = `Option ${selectedKey} selected.`;

            updateLiveStatusBadge();
            const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
            if (pills[currentQuestionIndex]) {
                updatePillState(pills[currentQuestionIndex], currentQuestionIndex);
            }
            return;
        }

        // PRACTICE MODE:
        // If the question is already solved, don't allow selecting options
        if (state.solved) {
            return;
        }

        // Core behavior: selecting another option immediately removes any previous red state
        clearPreviousRedStates();

        // CASE 1: WRONG CHOICE SELECTED
        if (selectedKey !== correctKey) {
            // Record attempt for stats
            if (!state.attempts.includes(selectedKey)) {
                state.attempts.push(selectedKey);
            }

            // Wrong option turns RED temporarily with shake
            clickedBtn.classList.add('wrong-temp');
            document.getElementById('answerFeedback').textContent = `Option ${selectedKey} is incorrect. Try again.`;
            currentlyRedButton = clickedBtn;

            // Play subtle vibration on supported mobile devices
            if (navigator.vibrate) {
                navigator.vibrate(80);
            }

            // After temporary flash (~1000ms), remove red state smoothly
            wrongOptionTimer = setTimeout(() => {
                clickedBtn.classList.remove('wrong-temp');
                if (currentlyRedButton === clickedBtn) {
                    currentlyRedButton = null;
                }
                wrongOptionTimer = null;
            }, 1000);

            // Update navigator strip
            const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
            if (pills[currentQuestionIndex]) {
                updatePillState(pills[currentQuestionIndex], currentQuestionIndex);
            }
            return;
        }

        // CASE 2: CORRECT CHOICE SELECTED!
        if (state.attempts.length === 0) {
            state.firstTryCorrect = true;
        }
        state.solved = true;
        state.selectedAnswer = selectedKey;

        // Turn green and lock
        clickedBtn.classList.add('correct', 'locked');

        // All other options are dimmed and locked
        const allOptionBtns = elements.optionsContainer.querySelectorAll('.option-btn');
        allOptionBtns.forEach(btn => {
            btn.classList.add('locked');
            btn.setAttribute('aria-disabled', 'true');
            if (btn !== clickedBtn) {
                btn.classList.add('option-dimmed');
            }
        });

        // Reveal 1-2 line explanation smoothly
        elements.explanationBox.classList.add('visible');
        QuizContent.render(elements.explanationContent, q.explanation || `Option ${q.correctAnswer} is the verified correct answer.`);
        document.getElementById('answerFeedback').textContent = `Correct. Option ${selectedKey}. Explanation is now available below.`;
        // Only a new correct answer triggers this, never a re-render or a revisit.
        cancelAnimationFrame(revealFrame);
        revealFrame = requestAnimationFrame(() => {
            const box = elements.explanationBox.getBoundingClientRect();
            const headerBottom = document.querySelector('.app-header').getBoundingClientRect().bottom;
            if (box.top < headerBottom || box.bottom > window.innerHeight - 96) {
                elements.explanationBox.scrollIntoView({ block: 'start', behavior: scrollBehavior() });
            }
        });

        // Pulse the Next Question button to encourage moving forward
        elements.nextQuestionBtn.classList.add('next-btn-pulse');

        // Update score badge and navigator strip
        updateLiveStatusBadge();

        const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
        if (pills[currentQuestionIndex]) {
            updatePillState(pills[currentQuestionIndex], currentQuestionIndex);
        }
    }

    // ==========================================================================
    // Navigation & Exam Tool Handlers
    // ==========================================================================
    function setupQuizControls() {
        elements.nextQuestionBtn.addEventListener('click', handleNextQuestion);
        elements.prevQuestionBtn.addEventListener('click', handlePrevQuestion);

        if (elements.submitExamBtn) {
            elements.submitExamBtn.addEventListener('click', openSubmitExamModal);
        }

        if (elements.flagQuestionBtn) {
            elements.flagQuestionBtn.addEventListener('click', () => {
                if (quizMode !== 'exam' || examSubmitted) return;
                const state = quizState[currentQuestionIndex];
                state.flagged = !state.flagged;
                elements.flagQuestionBtn.classList.toggle('flagged', state.flagged);
                elements.flagQuestionBtn.querySelector('span').textContent = state.flagged ? '⚑ Flagged' : '⚑ Flag for Review';

                const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
                if (pills[currentQuestionIndex]) {
                    updatePillState(pills[currentQuestionIndex], currentQuestionIndex);
                }
            });
        }

        if (elements.clearAnswerBtn) {
            elements.clearAnswerBtn.addEventListener('click', () => {
                if (quizMode !== 'exam' || examSubmitted) return;
                const state = quizState[currentQuestionIndex];
                state.selectedAnswer = null;
                elements.clearAnswerBtn.disabled = true;

                const allOptionBtns = elements.optionsContainer.querySelectorAll('.option-btn');
                allOptionBtns.forEach(btn => {
                    btn.classList.remove('exam-selected');
                    btn.setAttribute('aria-pressed', 'false');
                });

                document.getElementById('answerFeedback').textContent = 'Selection cleared.';
                updateLiveStatusBadge();
                const pills = elements.questionNavStrip.querySelectorAll('.q-nav-pill');
                if (pills[currentQuestionIndex]) {
                    updatePillState(pills[currentQuestionIndex], currentQuestionIndex);
                }
            });
        }
    }

    function handleNextQuestion() {
        if (currentQuestionIndex < currentQuestions.length - 1) {
            goToQuestion(currentQuestionIndex + 1);
        } else if (quizMode === 'exam') {
            openSubmitExamModal();
        } else {
            showQuizResults();
        }
    }

    function handlePrevQuestion() {
        if (currentQuestionIndex > 0) {
            goToQuestion(currentQuestionIndex - 1);
        }
    }

    function goToQuestion(idx) {
        if (idx >= 0 && idx < currentQuestions.length) {
            currentQuestionIndex = idx;
            renderCurrentQuestion();
        }
    }

    // Keyboard Shortcuts (A/B/C/D or 1/2/3/4 to choose; Arrow keys or Enter for next/prev)
    function setupKeyboardNavigation() {
        window.addEventListener('keydown', (e) => {
            // Do not capture keyboard if an input/textarea or modal is active
            if (
                ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) ||
                document.activeElement.closest('.rich-code-viewport') ||
                elements.editorModal.classList.contains('active') ||
                (elements.submitExamModal && elements.submitExamModal.classList.contains('active'))
            ) {
                return;
            }

            if (document.activeElement.tagName === 'BUTTON' && ['Enter', ' '].includes(e.key)) return;

            // Only active in quiz view
            if (!elements.quizView.classList.contains('active')) return;

            const key = e.key.toUpperCase();

            // Arrow Right / Enter -> Next Question
            if (e.key === 'ArrowRight' || (e.key === 'Enter' && quizState[currentQuestionIndex]?.solved)) {
                e.preventDefault();
                handleNextQuestion();
                return;
            }

            // Arrow Left -> Previous Question
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                handlePrevQuestion();
                return;
            }

            // Number 1-4 or letter A-D selection
            let optKey = null;
            if (['A', 'B', 'C', 'D', 'E', 'F'].includes(key)) {
                optKey = key;
            } else if (['1', '2', '3', '4', '5', '6'].includes(key)) {
                const charCode = 65 + (parseInt(key, 10) - 1);
                optKey = String.fromCharCode(charCode);
            }

            if (optKey) {
                const targetBtn = elements.optionsContainer.querySelector(`.option-btn[data-key="${optKey}"]`);
                if (targetBtn) {
                    targetBtn.click();
                }
            }
        });
    }

    // ==========================================================================
    // Exam Submit Confirmation & Grading
    // ==========================================================================
    function setupSubmitExamModal() {
        if (!elements.submitExamModal) return;

        const closeModal = () => elements.submitExamModal.classList.remove('active');

        if (elements.closeSubmitExamBtn) elements.closeSubmitExamBtn.addEventListener('click', closeModal);
        if (elements.cancelSubmitExamBtn) elements.cancelSubmitExamBtn.addEventListener('click', closeModal);
        if (elements.confirmSubmitExamBtn) {
            elements.confirmSubmitExamBtn.addEventListener('click', () => {
                closeModal();
                submitExam(false);
            });
        }
        elements.submitExamModal.addEventListener('click', (e) => {
            if (e.target === elements.submitExamModal) closeModal();
        });
        elements.submitExamModal.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeModal();
            }
        });
    }

    function openSubmitExamModal() {
        if (quizMode !== 'exam' || examSubmitted) return;

        const total = currentQuestions.length;
        const answered = Object.values(quizState).filter(s => Boolean(s.selectedAnswer)).length;
        const unanswered = total - answered;
        const flagged = Object.values(quizState).filter(s => Boolean(s.flagged)).length;

        if (elements.submitAnsweredCount) elements.submitAnsweredCount.textContent = answered;
        if (elements.submitUnansweredCount) elements.submitUnansweredCount.textContent = unanswered;
        if (elements.submitFlaggedCount) elements.submitFlaggedCount.textContent = flagged;

        if (elements.submitExamSummaryText) {
            elements.submitExamSummaryText.textContent = unanswered > 0
                ? `You still have ${unanswered} unanswered question${unanswered === 1 ? '' : 's'}. Are you sure you want to submit your exam?`
                : 'All questions have been answered. Ready to submit and view your score?';
        }

        elements.submitExamModal.classList.add('active');
        if (elements.confirmSubmitExamBtn) {
            elements.confirmSubmitExamBtn.focus();
        }
    }

    function submitExam(autoSubmitted = false) {
        if (examSubmitted) return;
        examSubmitted = true;
        examTimeExpired = Boolean(autoSubmitted);
        stopExamTimer();

        if (elements.submitExamModal) {
            elements.submitExamModal.classList.remove('active');
        }

        if (autoSubmitted) {
            showToast("Time's up! Your exam has been submitted.");
        } else {
            showToast('Exam submitted! Here is your score breakdown.');
        }

        showQuizResults();
    }

    // ==========================================================================
    // Results & Summary
    // ==========================================================================
    function showQuizResults() {
        const total = currentQuestions.length;

        if (quizMode === 'exam') {
            let correctCount = 0;
            let wrongCount = 0;
            let unansweredCount = 0;

            currentQuestions.forEach((q, idx) => {
                const state = quizState[idx];
                const chosen = state.selectedAnswer ? state.selectedAnswer.toUpperCase() : null;
                if (!chosen) {
                    unansweredCount += 1;
                } else if (chosen === q.correctAnswer.toUpperCase()) {
                    correctCount += 1;
                } else {
                    wrongCount += 1;
                }
            });

            const percent = total > 0 ? Math.round((correctCount / total) * 100) : 0;
            const timeTakenStr = formatDuration(examElapsedSeconds);

            if (elements.resultsTitle) {
                elements.resultsTitle.textContent = examTimeExpired ? "Time's Up — Exam Submitted!" : 'Exam Completed!';
            }
            if (elements.resultsSubtitle) {
                elements.resultsSubtitle.textContent = `You scored ${correctCount} out of ${total} (${percent}%) in ${timeTakenStr}.`;
            }

            if (elements.resultsStatsGrid) elements.resultsStatsGrid.classList.add('exam-grid');
            elements.scorePercent.textContent = `${percent}%`;
            elements.statTotalQ.textContent = `${correctCount} / ${total}`;
            if (elements.statTotalLabel) elements.statTotalLabel.textContent = 'Final Score';

            elements.statCorrect.textContent = wrongCount;
            if (elements.statCorrectLabel) elements.statCorrectLabel.textContent = 'Wrong Answers';

            elements.statAccuracy.textContent = unansweredCount;
            if (elements.statAccuracyLabel) elements.statAccuracyLabel.textContent = 'Unanswered';

            if (elements.statTimeBox) elements.statTimeBox.hidden = false;
            if (elements.statTimeTaken) elements.statTimeTaken.textContent = timeTakenStr;

            if (elements.restartQuizLabel) elements.restartQuizLabel.textContent = 'Retake Exam';
            if (elements.retryMissedLabel) elements.retryMissedLabel.textContent = 'Retake Missed Questions';
            if (elements.switchToPracticeBtn) elements.switchToPracticeBtn.hidden = false;

            const radius = 54;
            const circumference = 2 * Math.PI * radius;
            const offset = circumference - (percent / 100) * circumference;
            elements.scoreCircleProgress.style.strokeDasharray = `${circumference} ${circumference}`;
            elements.scoreCircleProgress.style.strokeDashoffset = offset;

            renderReviewList();
            switchView('results');
            return;
        }

        // PRACTICE MODE RESULTS
        if (elements.resultsTitle) elements.resultsTitle.textContent = 'Quiz Completed!';
        if (elements.resultsSubtitle) {
            elements.resultsSubtitle.textContent = 'Great job practicing! Review your detailed question breakdown and retry any missed questions below.';
        }
        if (elements.resultsStatsGrid) elements.resultsStatsGrid.classList.remove('exam-grid');
        if (elements.statTimeBox) elements.statTimeBox.hidden = true;
        if (elements.switchToPracticeBtn) elements.switchToPracticeBtn.hidden = true;

        if (elements.statTotalLabel) elements.statTotalLabel.textContent = 'Total Questions';
        if (elements.statCorrectLabel) elements.statCorrectLabel.textContent = 'Questions Solved';
        if (elements.statAccuracyLabel) elements.statAccuracyLabel.textContent = 'First-Try Accuracy';
        if (elements.restartQuizLabel) elements.restartQuizLabel.textContent = 'Restart Full Quiz';
        if (elements.retryMissedLabel) elements.retryMissedLabel.textContent = 'Retry Missed Questions';

        const solved = Object.values(quizState).filter(s => s.solved).length;
        const firstTryCount = Object.values(quizState).filter(s => s.firstTryCorrect).length;
        const percent = Math.round((solved / total) * 100);
        const accuracy = Math.round((firstTryCount / total) * 100);

        elements.scorePercent.textContent = `${percent}%`;
        elements.statTotalQ.textContent = total;
        elements.statCorrect.textContent = `${solved} / ${total}`;
        elements.statAccuracy.textContent = `${accuracy}%`;

        // Animate SVG circular progress
        const radius = 54;
        const circumference = 2 * Math.PI * radius;
        const offset = circumference - (percent / 100) * circumference;
        elements.scoreCircleProgress.style.strokeDasharray = `${circumference} ${circumference}`;
        elements.scoreCircleProgress.style.strokeDashoffset = offset;

        // Populate question review breakdown
        renderReviewList();

        switchView('results');
    }

    function renderReviewList() {
        elements.reviewList.innerHTML = '';

        currentQuestions.forEach((q, idx) => {
            const state = quizState[idx];
            const item = document.createElement('div');
            item.className = 'review-item';

            let statusBadge = '';
            let yourAnswerHtml = '';

            if (quizMode === 'exam') {
                const chosen = state.selectedAnswer ? state.selectedAnswer.toUpperCase() : null;
                const isCorrect = chosen === q.correctAnswer.toUpperCase();
                if (!chosen) {
                    statusBadge = '<span style="color:#f59e0b; font-weight:600;">— Unanswered</span>';
                    yourAnswerHtml = '<div class="review-your-ans your-ans-skipped"><strong>Your Answer:</strong> Not answered</div>';
                } else if (isCorrect) {
                    statusBadge = '<span style="color:#10b981; font-weight:600;">✓ Correct</span>';
                    const chosenOpt = q.options.find(o => o.key.toUpperCase() === chosen);
                    yourAnswerHtml = `<div class="review-your-ans your-ans-correct">Your Answer (${escapeHtml(chosen)}): ${escapeHtml(chosenOpt ? chosenOpt.text : '')}</div>`;
                } else {
                    statusBadge = '<span style="color:#ef4444; font-weight:600;">✕ Wrong</span>';
                    const chosenOpt = q.options.find(o => o.key.toUpperCase() === chosen);
                    yourAnswerHtml = `<div class="review-your-ans your-ans-wrong">Your Answer (${escapeHtml(chosen)}): ${escapeHtml(chosenOpt ? chosenOpt.text : '')}</div>`;
                }
            } else {
                statusBadge = state.firstTryCorrect
                    ? '<span style="color:#10b981; font-weight:600;">✓ Correct (1st Try)</span>'
                    : (state.solved
                        ? `<span style="color:#f59e0b; font-weight:600;">✓ Solved (${state.attempts.length} retries)</span>`
                        : '<span style="color:#ef4444; font-weight:600;">✕ Unsolved</span>');
            }

            const correctOpt = q.options.find(o => o.key === q.correctAnswer);
            const correctText = correctOpt ? correctOpt.text : '';

            const { promptText, codeText, subPromptText } = analyzeQuestionContent(q);

            let codeSnippetHtml = '';
            if (codeText) {
                codeSnippetHtml = `<div class="review-code-block"><pre><code>${escapeHtml(codeText)}</code></pre></div>`;
            }
            let subPromptHtml = '';
            if (subPromptText) {
                subPromptHtml = `<div class="review-q-subprompt">${escapeHtml(subPromptText)}</div>`;
            }

            item.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                    <div class="review-q-title">Q${idx + 1}. ${escapeHtml(promptText)}</div>
                    <div>${statusBadge}</div>
                </div>
                ${codeSnippetHtml}
                ${subPromptHtml}
                ${yourAnswerHtml}
                <div class="review-ans-row">
                    <strong>Correct Option (${escapeHtml(q.correctAnswer)}):</strong> ${escapeHtml(correctText)}
                </div>
                ${q.explanation ? `<div class="review-exp-row"><strong>Explanation:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
            `;

            QuizContent.render(item.querySelector('.review-q-title'), `Q${idx + 1}. ${promptText}`);
            if (subPromptText) QuizContent.render(item.querySelector('.review-q-subprompt'), subPromptText);
            if (quizMode === 'exam') {
                const yourRow = item.querySelector('.review-your-ans');
                if (yourRow && state.selectedAnswer) {
                    const chosen = state.selectedAnswer.toUpperCase();
                    const chosenOpt = q.options.find(o => o.key.toUpperCase() === chosen);
                    QuizContent.render(yourRow, `Your Answer (${chosen}): ${chosenOpt ? chosenOpt.text : ''}`);
                }
            }
            QuizContent.render(item.querySelector('.review-ans-row'), `Correct Option (${q.correctAnswer}): ${correctText}`);
            if (q.explanation) QuizContent.render(item.querySelector('.review-exp-row'), `Explanation: ${q.explanation}`);
            elements.reviewList.appendChild(item);
        });
    }

    function setupResultsControls() {
        elements.restartQuizBtn.addEventListener('click', () => {
            startQuizWithQuestions(currentQuestions, quizMode);
        });

        elements.retryMissedBtn.addEventListener('click', () => {
            const missedQuestions = quizMode === 'exam'
                ? currentQuestions.filter((q, idx) => !quizState[idx].selectedAnswer || quizState[idx].selectedAnswer.toUpperCase() !== q.correctAnswer.toUpperCase())
                : currentQuestions.filter((q, idx) => !quizState[idx].firstTryCorrect);

            if (missedQuestions.length === 0) {
                showToast('Congratulations! You got every question right!');
                return;
            }
            startQuizWithQuestions(missedQuestions, quizMode);
            showToast(`Retrying ${missedQuestions.length} missed question${missedQuestions.length === 1 ? '' : 's'}!`);
        });

        if (elements.switchToPracticeBtn) {
            elements.switchToPracticeBtn.addEventListener('click', () => {
                startQuizWithQuestions(currentQuestions, 'practice');
                showToast('Switched to Practice Mode!');
            });
        }

        elements.resultsUploadBtn.addEventListener('click', () => {
            switchView('upload');
        });
    }

    // ==========================================================================
    // Question Editor & Review Modal
    // ==========================================================================
    function setupEditorEvents() {
        elements.closeEditorBtn.addEventListener('click', closeEditorModal);
        document.getElementById('cancelEditorBtn').addEventListener('click', closeEditorModal);
        elements.editorModal.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') { event.preventDefault(); closeEditorModal(); }
            if (event.key !== 'Tab') return;
            const controls = [...elements.editorModal.querySelectorAll('button, input, textarea')].filter(el => !el.disabled);
            const first = controls[0], last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        });
        elements.saveEditorBtn.addEventListener('click', saveEditorChanges);
        elements.addQuestionBtn.addEventListener('click', addNewQuestionInEditor);

        // Click outside modal dialog to dismiss
        elements.editorModal.addEventListener('click', (e) => {
            if (e.target === elements.editorModal) {
                closeEditorModal();
            }
        });
    }

    function openEditorModal() {
        if (!currentQuestions || currentQuestions.length === 0) {
            showToast('No questions currently loaded to edit.');
            return;
        }

        renderEditorList();
        editorOpener = document.activeElement;
        elements.editorModal.classList.add('active');
        document.querySelector('main').inert = true;
        document.querySelector('header').inert = true;
        document.body.style.overflow = 'hidden';
        elements.closeEditorBtn.focus();
    }

    function closeEditorModal() {
        elements.editorModal.classList.remove('active');
        document.querySelector('main').inert = false;
        document.querySelector('header').inert = false;
        document.body.style.overflow = '';
        editorOpener?.focus();
    }

    function renderEditorList() {
        elements.editorContainer.innerHTML = '';

        currentQuestions.forEach((q, idx) => {
            const card = document.createElement('div');
            card.className = 'editor-card';
            card.dataset.index = idx;

            let optionsHtml = '';
            q.options.forEach((opt) => {
                const isSelected = (opt.key === q.correctAnswer);
                optionsHtml += `
                    <div style="display:flex; align-items:center; gap:0.5rem; margin-bottom:0.4rem;">
                        <input type="radio" name="ans_${idx}" value="${opt.key}" ${isSelected ? 'checked' : ''} title="Mark as correct answer">
                        <span style="font-weight:700; width:20px;">${opt.key}</span>
                        <textarea aria-label="Option ${opt.key}" class="editor-input opt-text-input" data-key="${opt.key}" placeholder="Option text">${escapeHtml(opt.text)}</textarea>
                    </div>
                `;
            });

            card.innerHTML = `
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span class="editor-label">Question ${idx + 1}</span>
                    <button class="btn btn-ghost btn-sm delete-q-btn" style="color:#ef4444;" title="Delete this question">Delete</button>
                </div>
                <textarea aria-label="Question content" class="editor-textarea q-text-input" placeholder="Question prompt">${escapeHtml(q.question)}</textarea>
                <div class="editor-label" style="margin-top:0.4rem;">Options (select radio for correct answer)</div>
                <div class="editor-options-box">${optionsHtml}</div>
                <div class="editor-label" style="margin-top:0.4rem;">Explanation</div>
                <textarea aria-label="Explanation" class="editor-input q-exp-input" placeholder="Explanation shown when answered correctly">${escapeHtml(q.explanation || '')}</textarea>
            `;

            card.querySelector('.delete-q-btn').addEventListener('click', () => {
                card.remove();
            });

            elements.editorContainer.appendChild(card);
        });
    }

    function addNewQuestionInEditor() {
        const newIndex = Math.max(-1, ...[...elements.editorContainer.querySelectorAll('.editor-card')].map(c => Number(c.dataset.index))) + 1;
        const card = document.createElement('div');
        card.className = 'editor-card';
        card.dataset.index = newIndex;

        const defaultOptions = [
            { key: 'A', text: 'Option A' },
            { key: 'B', text: 'Option B' },
            { key: 'C', text: 'Option C' },
            { key: 'D', text: 'Option D' }
        ];

        let optionsHtml = '';
        defaultOptions.forEach((opt, oIdx) => {
            optionsHtml += `
                <div style="display:flex; align-items:center; gap:0.5rem; margin-bottom:0.4rem;">
                    <input type="radio" name="ans_${newIndex}" value="${opt.key}" ${oIdx === 0 ? 'checked' : ''} title="Mark as correct answer">
                    <span style="font-weight:700; width:20px;">${opt.key}</span>
                    <textarea aria-label="Option ${opt.key}" class="editor-input opt-text-input" data-key="${opt.key}" placeholder="Option text">${escapeHtml(opt.text)}</textarea>
                </div>
            `;
        });

        card.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <span class="editor-label">Question ${newIndex + 1} (New)</span>
                <button class="btn btn-ghost btn-sm delete-q-btn" style="color:#ef4444;" title="Delete this question">Delete</button>
            </div>
            <textarea aria-label="Question content" class="editor-textarea q-text-input" placeholder="Question prompt">New Question prompt here</textarea>
            <div class="editor-label" style="margin-top:0.4rem;">Options (select radio for correct answer)</div>
            <div class="editor-options-box">${optionsHtml}</div>
            <div class="editor-label" style="margin-top:0.4rem;">Explanation</div>
            <textarea aria-label="Explanation" class="editor-input q-exp-input" placeholder="Explanation shown when answered correctly">Option A is the correct answer.</textarea>
        `;

        card.querySelector('.delete-q-btn').addEventListener('click', () => {
            card.remove();
        });

        elements.editorContainer.appendChild(card);
        card.scrollIntoView({ behavior: scrollBehavior() });
    }

    function saveEditorChanges() {
        const cards = elements.editorContainer.querySelectorAll('.editor-card');
        const updatedList = [];

        cards.forEach((card, idx) => {
            const qText = card.querySelector('.q-text-input').value.trim();
            const expText = card.querySelector('.q-exp-input').value.trim();
            const checkedRadio = card.querySelector('input[type="radio"]:checked');
            const correctAns = checkedRadio ? checkedRadio.value : 'A';

            const optInputs = card.querySelectorAll('.opt-text-input');
            const options = [];
            optInputs.forEach(input => {
                options.push({
                    key: input.dataset.key,
                    text: input.value.trim()
                });
            });

            if (qText && options.length >= 2) {
                const analysis = parser.extractQuestionAndCode(qText);
                updatedList.push({
                    id: idx + 1,
                    number: idx + 1,
                    question: qText,
                    prompt: analysis.prompt || qText,
                    code: analysis.code,
                    subPrompt: analysis.subPrompt,
                    options: options,
                    correctAnswer: correctAns,
                    explanation: expText || `Option ${correctAns} is correct.`
                });
            }
        });

        if (updatedList.length === 0) {
            showToast('Quiz must contain at least 1 valid question with 2+ options.');
            return;
        }

        closeEditorModal();
        startQuizWithQuestions(updatedList, quizMode);
        try {
            localStorage.setItem('quizview.questions', JSON.stringify(updatedList));
            showToast('Quiz saved in this browser.');
        } catch (_) { showToast('Changes applied. Browser storage is unavailable; keep this tab open.'); }
    }

    // ==========================================================================
    // On-The-Fly Sample PDF Generator
    // ==========================================================================
    function generateAndDownloadSamplePdf() {
        // Construct a standard, valid PDF document containing MCQs with answer keys and explanations
        const stream = `BT
/F1 16 Tf
50 730 Td
(Computer Science & Web Tech Quiz) Tj
/F1 11 Tf
0 -35 Td
(1. What does CSS stand for in web development?) Tj
0 -18 Td
(A) Creative Style Sheets) Tj
0 -16 Td
(B) Cascading Style Sheets) Tj
0 -16 Td
(C) Computer System Syntax) Tj
0 -16 Td
(D) Colorful Styling Software) Tj
0 -18 Td
(Answer: B) Tj
0 -16 Td
(Explanation: CSS stands for Cascading Style Sheets, used to style HTML elements.) Tj

0 -32 Td
(2. Which data structure uses First-In-First-Out FIFO order?) Tj
0 -18 Td
(A) Stack) Tj
0 -16 Td
(B) Binary Tree) Tj
0 -16 Td
(C) Queue) Tj
0 -16 Td
(D) Hash Map) Tj
0 -18 Td
(Answer: C) Tj
0 -16 Td
(Explanation: A Queue processes items in the exact order they arrive.) Tj

0 -32 Td
(3. What is the standard HTTP response code for a successful request?) Tj
0 -18 Td
(A) 200 OK) Tj
0 -16 Td
(B) 404 Not Found) Tj
0 -16 Td
(C) 500 Internal Error) Tj
0 -16 Td
(D) 301 Redirect) Tj
0 -18 Td
(Answer: A) Tj
0 -16 Td
(Explanation: HTTP 200 OK is the standard response for successful HTTP requests.) Tj
ET`.replace(/^\((.*)\) Tj$/gm, (_, text) =>
            `(${text.replace(/[\\()]/g, '\\$&')}) Tj`);

        // Compute byte offsets instead of relying on hard-coded xref positions.
        const objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
            `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
        ];
        let sampleText = '%PDF-1.4\n';
        const offsets = [0];
        objects.forEach((object, index) => {
            offsets.push(new TextEncoder().encode(sampleText).length);
            sampleText += `${index + 1} 0 obj\n${object}\nendobj\n`;
        });
        const xref = new TextEncoder().encode(sampleText).length;
        sampleText += 'xref\n0 6\n0000000000 65535 f \n';
        sampleText += offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
        sampleText += `trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;

        const blob = new Blob([sampleText], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'sample-mcq-quiz.pdf';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast('Sample PDF downloaded! Try uploading it now.');
    }

    // ==========================================================================
    // Utility Helpers
    // ==========================================================================
    function showToast(msg) {
        if (!elements.toast) return;
        elements.toastText.textContent = msg;
        elements.toast.classList.add('show');
        clearTimeout(elements.toast._timer);
        elements.toast._timer = setTimeout(() => {
            elements.toast.classList.remove('show');
        }, 3800);
    }

    function analyzeQuestionContent(q) {
        const analysis = parser.extractQuestionAndCode(q.question);
        const codeText = (analysis.code !== null && analysis.code !== undefined) ? analysis.code : (q.code || null);
        const codeLang = analysis.codeLang || q.codeLang || null;
        const promptText = (codeText && analysis.prompt) ? analysis.prompt : (q.prompt || analysis.prompt || q.question);
        const subPromptText = (analysis.subPrompt !== null && analysis.subPrompt !== undefined) ? analysis.subPrompt : (q.subPrompt || null);
        return { promptText, codeText, codeLang, subPromptText };
    }

    function escapeHtml(str) {
        if (!str) return '';
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // Start on DOM ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
