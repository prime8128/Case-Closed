import { useEffect, useMemo, useRef, useState } from 'react';

const API_PATH = '/api/claude';
const TOTAL_DURATION = 480;

const sanitizeCalc = (expression) => expression.replace(/[^0-9.+\-*/()%\s]/g, '');
const evaluateCalc = (expression) => {
  try {
    // Replace display operators with JavaScript operators and remove spaces
    let expr = String(expression)
      .replace(/−/g, '-')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/\s+/g, '');
    
    // Only allow valid math characters
    if (!/^[\d.+\-*/()\s]*$/.test(expr)) {
      return 'Error';
    }
    
    // Prevent division by zero
    if (/\/\s*0(?![.\d])/.test(expr)) {
      return 'Error';
    }
    
    // eslint-disable-next-line no-new-func
    const result = Function(`"use strict"; return (${expr})`)();
    return typeof result === 'number' && Number.isFinite(result) ? String(result) : 'Error';
  } catch {
    return 'Error';
  }
};

const stripFences = (text) => {
  const cleaned = String(text)
    .replace(/```/g, '')
    .replace(/```json/gi, '')
    .trim();
  // Try to extract the first JSON object or array from the text robustly.
  const firstBrace = cleaned.search(/[\{\[]/);
  const lastBrace = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace >= firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1).trim();
  }
  const match = cleaned.match(/\{[\s\S]*\}$/);
  return match ? match[0] : cleaned;
};

const parseStrictJson = (text) => {
  const candidate = stripFences(text);
  try {
    return JSON.parse(candidate);
  } catch (error) {
    const fallback = candidate
      .replace(/\n/g, ' ')
      .replace(/,(?=\s*\}|\s*\])/g, '')
      .replace(/([\{\[])(\s*)([A-Za-z0-9_]+)(\s*):/g, '$1"$3":');
    return JSON.parse(fallback);
  }
};

const systemCasePrompt = `You are an expert BYU Marriott Strategic Management case interviewer. Generate a single market-sizing case question in the signature BYU Marriott style. Output strictly valid JSON only, no markdown, no backticks, no extra explanation. The JSON must include title, structureType, scenario, and modelAnswer with helpfulFacts, distractingFacts, keyAssumptions, calculations, finalAnswer.

Follow this template closely:
- Use a realistic Utah/BYU/LDS/local-business flavor, but do not default to a single theme or repeated niche.
- Use a business scenario that could plausibly appear in a BYU Marriott live interview across many industries. Rotate among different sectors and contexts so the set feels random and varied.
- The scenario must include helpful facts needed for the math, 1-2 distracting facts that look useful but are traps, and 1-2 explicit assumptions the candidate should state out loud.
- The numbers must be clean, rounded, and solvable by mental math.
- End with one clear closing question such as how many, how often, how much, or what annual revenue.
- Vary the structure across sessions: ratio-transfer from a comparable, capacity/throughput, per-capita market share, penetration funnel, or demand-funnel-to-count.
- For Two-stage difficulty, require chaining two assumptions in the hidden model answer.
- Avoid repeating the same industry, geography, or structure too often. Make the case pool feel broad, balanced, and genuinely random.

The modelAnswer should include helpfulFacts, distractingFacts, keyAssumptions, calculations, and finalAnswer in a concise interview-style form.`;

const systemAnalysisPrompt = `You are a rigorous case grader for a BYU Marriott market-sizing interview. Grade the candidate's spoken transcript using the provided question and hidden model answer. Output strictly valid JSON only. No markdown, no backticks, no commentary. The JSON must include overallScore, dimensions, strengths, improvements, topCandidate, and modelAnswer. Dimensions must be exactly 5 objects with name, score, and justification. Score each dimension on a 1-5 scale, where 1 is weak, 3 is acceptable, 5 is excellent. Then compute overallScore as a percentage from 0-100 using the five dimensions as the primary basis (roughly 20 points each). Reward clear structure: facts -> distractors -> assumptions -> calculations -> final answer. Do not give a raw sum out of 25; give a true overall score out of 100. The transcript may include early reading aloud of the prompt, note-taking, and thinking aloud before the final structured answer. Judge the full process fairly, not only the last sentence.`;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const formatSeconds = (seconds) => {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const TimerRing = ({ seconds, total, label }) => {
  const progress = clamp(seconds / total, 0, 1);
  const dash = 283 * progress;
  return (
    <div className="timer-ring" aria-label={`${label} ${formatSeconds(seconds)}`}>
      <svg viewBox="0 0 100 100" className={seconds < 30 ? 'danger' : ''}>
        <circle cx="50" cy="50" r="45" className="ring-bg" />
        <circle
          cx="50"
          cy="50"
          r="45"
          className="ring-progress"
          style={{ strokeDasharray: `${dash} 283` }}
        />
      </svg>
      <div className="timer-label">
        <span>{label}</span>
        <strong>{formatSeconds(seconds)}</strong>
      </div>
    </div>
  );
};

function App() {
  const [phase, setPhase] = useState('start');
  const [difficulty, setDifficulty] = useState('Standard');
  const [loadingMessage, setLoadingMessage] = useState('');
  const [caseData, setCaseData] = useState(null);
  const [error, setError] = useState('');
  const [timeLeft, setTimeLeft] = useState(TOTAL_DURATION);
  const [showCalculator, setShowCalculator] = useState(false);
  const [calculatorValue, setCalculatorValue] = useState('0');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [analysisResult, setAnalysisResult] = useState(null);
  const [voiceSupported, setVoiceSupported] = useState(true);
  const [recordingError, setRecordingError] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [recordingActive, setRecordingActive] = useState(false);
  const [userTranscript, setUserTranscript] = useState('');

  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const transcriptRef = useRef('');
  const processedFinalIndexRef = useRef(0);
  const phaseRef = useRef('start');

  const hasSpeechAPI = useMemo(() => {
    return typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if ((phase === 'read' || phase === 'respond') && timeLeft > 0) {
      const timer = setInterval(() => setTimeLeft((sec) => sec - 1), 1000);
      return () => clearInterval(timer);
    }
  }, [phase, timeLeft]);

  useEffect(() => {
    if ((phase === 'read' || phase === 'respond') && timeLeft <= 0) {
      finishAnswer();
    }
  }, [timeLeft, phase]);

  useEffect(() => {
    if (phase === 'read' || phase === 'respond') {
      void startRecordingSession();
    }
    return () => stopRecordingSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  const startRecordingSession = async () => {
    setRecordingError('');
    setVoiceSupported(true);
    setLiveTranscript('');
    setUserTranscript('');
    setAudioUrl('');
    audioChunksRef.current = [];
    transcriptRef.current = '';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
      });
      recorder.start();
      setRecordingActive(true);
    } catch (err) {
      setRecordingError('Microphone permission or recording failed. Please allow audio to continue.');
      setRecordingActive(false);
    }

    if (hasSpeechAPI) {
      try {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.lang = 'en-US';
        recognition.onresult = (event) => {
          let interimTranscript = '';
          let finalCount = 0;
          for (let i = 0; i < event.results.length; i += 1) {
            const result = event.results[i];
            const transcript = result[0].transcript;
            if (result.isFinal) {
              if (i >= processedFinalIndexRef.current) {
                transcriptRef.current += transcript;
              }
              finalCount += 1;
            } else {
              interimTranscript += transcript;
            }
          }
          processedFinalIndexRef.current = finalCount;
          const combinedTranscript = `${transcriptRef.current}${interimTranscript}`;
          setLiveTranscript(combinedTranscript);
          setUserTranscript(combinedTranscript);
        };
        recognition.onerror = () => {
          setVoiceSupported(false);
        };
        recognition.onend = () => {
          if (phaseRef.current === 'read' || phaseRef.current === 'respond') {
            setTimeout(() => {
              if (phaseRef.current === 'read' || phaseRef.current === 'respond') {
                try {
                  recognition.start();
                } catch (error) {
                  setVoiceSupported(false);
                }
              }
            }, 300);
          }
        };
        processedFinalIndexRef.current = 0;
        recognition.start();
        recognitionRef.current = recognition;
      } catch (err) {
        setVoiceSupported(false);
      }
    } else {
      setVoiceSupported(false);
    }
  };

  const stopRecordingSession = () => {
    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      recognitionRef.current.onerror = null;
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setRecordingActive(false);
  };

  const fetchCase = async () => {
    setError('');
    setLoadingMessage('Generating a BYU Marriott market-sizing case...');
    setPhase('loading');
    setAnalysisResult(null);
    setTimeLeft(TOTAL_DURATION);
    setLiveTranscript('');
    setUserTranscript('');

    try {
      const response = await fetch(API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system: systemCasePrompt,
          messages: [
            {
              role: 'user',
              content: `Difficulty: ${difficulty}. Generate a single market-sizing case in BYU Marriott interview style, including local Utah context. Return strict JSON only.`,
            },
          ],
          max_tokens: 1200,
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`API returned ${response.status}: ${text}`);
      }

      const data = await response.json();
      const text = data.content?.[0]?.text || JSON.stringify(data);
      const parsed = parseStrictJson(text);
      if (!parsed || !parsed.scenario || !parsed.modelAnswer) {
        throw new Error('Response did not contain valid case JSON.');
      }
      setCaseData(parsed);
      setPhase('read');
      setLiveTranscript('');
      setUserTranscript('');
    } catch (err) {
      setError(err.message || 'Unable to generate case.');
      setPhase('start');
    }
  };

  const finishAnswer = async () => {
    stopRecordingSession();
    setPhase('analysis');
    setLoadingMessage('Grading your answer against a BYU Marriott rubric...');

    try {
      const transcript = userTranscript.trim() || liveTranscript.trim();
      const response = await fetch(API_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system: systemAnalysisPrompt,
          messages: [
            {
              role: 'user',
              content: `Question: ${caseData?.scenario}

Hidden model answer: ${JSON.stringify(caseData?.modelAnswer)}

Candidate transcript: ${transcript}

Grade the response using the required rubric and return strict JSON only.`,
            },
          ],
          max_tokens: 1200,
        }),
      });

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`API returned ${response.status}: ${text}`);
      }

      const data = await response.json();
      const text = data.content?.[0]?.text || JSON.stringify(data);
      const parsed = parseStrictJson(text);
      setAnalysisResult(parsed);
      setPhase('review');
    } catch (err) {
      setError(err.message || 'Unable to grade answer.');
      setPhase('respond');
    }
  };

  const handleCalculatorButton = (value) => {
    setCalculatorValue((current) => {
      // Clear
      if (value === 'C') {
        return '0';
      }

      // Backspace
      if (value === '↶') {
        const next = current.slice(0, -1).trim() || '0';
        return next === '' ? '0' : next;
      }

      // Equals
      if (value === '=') {
        return evaluateCalc(current);
      }

      // Check if value is an operator
      const isOperator = ['+', '−', '×', '÷'].includes(value);
      const lastChar = current.slice(-1);
      const isLastOperator = ['+', '−', '×', '÷'].includes(lastChar);

      // Handle operator button
      if (isOperator) {
        // Don't start with operator unless there's already a number
        if (current === '0') {
          return current + ' ' + value + ' ';
        }
        // Replace operator if last char is operator
        if (isLastOperator) {
          return current.slice(0, -1) + value + ' ';
        }
        // Append operator
        return current + ' ' + value + ' ';
      }

      // Handle percentage
      if (value === '%') {
        try {
          const num = parseFloat(current);
          return String(num / 100);
        } catch {
          return current;
        }
      }

      // Handle decimal point
      if (value === '.') {
        const parts = current.split(/\s+[+−×÷]\s+/);
        const lastNum = parts[parts.length - 1];
        if (lastNum && lastNum.includes('.')) {
          return current;
        }
        if (current.endsWith(' ')) {
          return current + '0.';
        }
        return current + value;
      }

      // Handle number button
      if (/^\d$/.test(value)) {
        // If display is 0 and we press a digit, replace it
        if (current === '0') {
          return value;
        }
        // If current ends with operator and space, start new number
        if (current.endsWith(' ')) {
          return current + value;
        }
        // Otherwise append
        return current + value;
      }

      return current;
    });
  };

  const renderStart = () => (
    <section className="card">
      <div className="hero">
        <p className="eyebrow">Practice for BYU Marriott strategic cases</p>
        <h1>Market Sizing Interview Simulator</h1>
        <p className="intro">
          Simulate a timed BYU Marriott case interview with local Utah flavor, live voice transcription, audio playback, and model scoring.
          Chrome is recommended. Spoken words are graded — not video.
        </p>
      </div>
      <div className="field-row">
        <label className="toggle-label">Difficulty</label>
        <div className="toggle-group" role="group" aria-label="Difficulty toggle">
          {['Standard', 'Two-stage'].map((option) => (
            <button
              key={option}
              className={difficulty === option ? 'toggle active' : 'toggle'}
              type="button"
              onClick={() => setDifficulty(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      <button className="primary-button" type="button" onClick={fetchCase}>
        Begin interview
      </button>
    </section>
  );

  const renderLoading = () => (
    <section className="card center-card">
      <p>{loadingMessage}</p>
      <div className="loader" />
    </section>
  );

  const renderRead = () => (
    <section className="card">
      <div className="header-row">
        <div>
          <p className="eyebrow">Interview phase</p>
          <h2>{caseData?.title}</h2>
          <p className="subtle">Speak your answer aloud while the case stays visible.</p>
        </div>
        <TimerRing seconds={timeLeft} total={TOTAL_DURATION} label="Time left" />
      </div>
      <div className="content-block">
        <p>{caseData?.scenario}</p>
      </div>
      {recordingError && <div className="alert">{recordingError}</div>}
      {!voiceSupported && (
        <div className="alert warning">
          Voice transcription is unavailable in this browser. Type your answer below instead.
        </div>
      )}
      <div className="transcript-block">
        <label htmlFor="transcript">Live transcript</label>
        {voiceSupported ? (
          <div className="transcript-box">{liveTranscript || 'Listening for your answer...'}</div>
        ) : (
          <textarea
            id="transcript"
            value={userTranscript}
            onChange={(event) => setUserTranscript(event.target.value)}
            placeholder="Type your answer here if voice is unavailable"
          />
        )}
      </div>
      <div className="controls-row">
        <button className="secondary-button" type="button" onClick={() => setShowCalculator((value) => !value)}>
          {showCalculator ? 'Hide calculator' : 'Show calculator'}
        </button>
        <button className="primary-button" type="button" onClick={finishAnswer}>
          Finish & get feedback
        </button>
      </div>
      {showCalculator && renderCalculator()}
      <p className="hint">The app records audio and transcribes live while you speak.</p>
    </section>
  );

  const renderRespond = () => (
    <section className="card">
      <div className="header-row">
        <div>
          <p className="eyebrow">Respond phase</p>
          <h2>{caseData?.title}</h2>
          <p className="subtle">Speak your answer aloud and keep the question visible.</p>
        </div>
        <TimerRing seconds={timeLeft} total={TOTAL_DURATION} label="Time left" />
      </div>
      {recordingError && <div className="alert">{recordingError}</div>}
      {!voiceSupported && (
        <div className="alert warning">
          Voice transcription is unavailable in this browser. Type your answer below instead.
        </div>
      )}
      <div className="content-block">
        <p>{caseData?.scenario}</p>
      </div>
      {showCalculator && renderCalculator()}
      <div className="transcript-block">
        <label htmlFor="transcript">Live transcript</label>
        {voiceSupported ? (
          <div className="transcript-box">{liveTranscript || 'Listening for your answer...'}</div>
        ) : (
          <textarea
            id="transcript"
            value={userTranscript}
            onChange={(event) => setUserTranscript(event.target.value)}
            placeholder="Type your answer here if voice is unavailable"
          />
        )}
      </div>
      <div className="controls-row">
        <button className="secondary-button" type="button" onClick={() => setShowCalculator((value) => !value)}>
          {showCalculator ? 'Hide calculator' : 'Show calculator'}
        </button>
        <button className="primary-button" type="button" onClick={finishAnswer}>
          Finish & get feedback
        </button>
      </div>
      <p className="hint">The app records audio and transcribes live while you speak.</p>
    </section>
  );

  const renderCalculator = () => (
    <div className="calculator">
      <div className="calc-display" aria-live="polite">{calculatorValue}</div>
      <div className="calc-grid">
        {['C', '↶', '%', '÷', '7', '8', '9', '×', '4', '5', '6', '−', '1', '2', '3', '+', '0', '.', '=',].map((key) => (
          <button
            key={key}
            type="button"
            className={key === '=' ? 'calc-equals' : ''}
            onClick={() => handleCalculatorButton(key)}
          >
            {key}
          </button>
        ))}
      </div>
    </div>
  );

  const renderReview = () => {
    const dimensions = analysisResult?.dimensions || [];
    const dimensionScores = dimensions
      .map((dim) => Number(dim.score))
      .filter((score) => Number.isFinite(score));
    const computedOverall = typeof analysisResult?.overallScore === 'number'
      ? analysisResult.overallScore
      : dimensionScores.length
        ? Math.round((dimensionScores.reduce((sum, score) => sum + score, 0) / dimensionScores.length / 5) * 100)
        : null;

    return (
    <section className="card">
      <div className="header-row">
        <div>
          <p className="eyebrow">Interview review</p>
          <h2>Scorecard</h2>
        </div>
        <div className="score-box">{computedOverall ?? '—'} / 100</div>
      </div>
      <div className="score-grid">
        {dimensions.map((dim) => (
          <div key={dim.name} className="score-item">
            <h3>{dim.name}</h3>
            <p className="score-value">{dim.score} / 5</p>
            <p>{dim.justification}</p>
          </div>
        ))}
      </div>
      <div className="feedback-block">
        <div>
          <h3>Strengths</h3>
          <ul>
            {(analysisResult?.strengths || []).map((item, index) => (<li key={index}>{item}</li>))}
          </ul>
        </div>
        <div>
          <h3>Improvements</h3>
          <ul>
            {(analysisResult?.improvements || []).map((item, index) => (<li key={index}>{item}</li>))}
          </ul>
        </div>
      </div>
      <div className="content-block">
        <h3>What a top candidate would have said</h3>
        <p>{analysisResult?.topCandidate}</p>
      </div>
      <div className="content-block">
        <h3>Hidden model answer</h3>
        <pre>{JSON.stringify(analysisResult?.modelAnswer || caseData?.modelAnswer, null, 2)}</pre>
      </div>
      {audioUrl && (
        <div className="content-block">
          <h3>Your recorded answer</h3>
          <audio controls src={audioUrl} />
        </div>
      )}
      <div className="controls-row">
        <button className="secondary-button" type="button" onClick={() => setPhase('start')}>
          Back to start
        </button>
      </div>
    </section>
    );
  };

  return (
    <div className="app-shell">
      <main>
        {error && <div className="alert">{error}</div>}
        {phase === 'start' && renderStart()}
        {phase === 'loading' && renderLoading()}
        {phase === 'read' && renderRead()}
        {phase === 'respond' && renderRespond()}
        {phase === 'analysis' && renderLoading()}
        {phase === 'review' && renderReview()}
      </main>
    </div>
  );
}

export default App;
