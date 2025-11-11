import React, { useState, useEffect, useMemo } from "react";
// Firebase Imports (Mandatory Boilerplate)
import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from "firebase/auth";
import { getFirestore, collection, doc, setDoc } from "firebase/firestore";

// --- Configuration and Constants ---

// Global variables provided by the Canvas environment
const appId = typeof __app_id !== "undefined" ? __app_id : "default-app-id";
const firebaseConfig =
  typeof __firebase_config !== "undefined" ? JSON.parse(__firebase_config) : {};

// Base URL and API Key for the simulated LLM call structure
const API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
const MODEL_NAME = "gemini-2.5-flash-preview-09-2025";
const apiKey = ""; // Canvas provides this dynamically if empty

const CHALLENGES = {
  HR: {
    title: "HR: Employee Retention Strategy",
    scenario:
      "Your company is experiencing a 15% voluntary turnover rate in the engineering department, specifically among employees with 3-5 years of tenure. Leadership needs a rapid, low-cost intervention plan.",
    task: "Write a prompt to Gemini asking it to generate three actionable, low-cost strategies to improve retention in the target demographic. You must request the output be formatted as a JSON array.",
  },
  IT: {
    title: "IT: Cloud Migration Risk Assessment",
    scenario:
      "Your team is planning to migrate a critical, legacy on-premise application (15 years old, complex dependencies) to a serverless cloud environment (GCP). The deadline is aggressive (6 weeks).",
    task: "Write a prompt to Gemini asking it to act as a Senior Cloud Architect, and list the top five most critical technical risks associated with this migration. The risks must be presented as a simple, numbered list, and the tone should be strictly formal.",
  },
  Sales: {
    title: "Sales: Cold Email Personalization",
    scenario:
      "You have a list of 50 potential leads who are CEOs of mid-sized manufacturing companies. You need to craft a compelling, personalized cold email that focuses on 'improving operational efficiency' using your new inventory tracking software.",
    task: "Write a prompt to Gemini asking it to draft a concise, persuasive 4-paragraph cold email template. You must specify the tone as 'confident yet friendly' and include a clear Call-to-Action (CTA) in the final paragraph.",
  },
  Marketing: {
    title: "Marketing: Social Media Campaign Concept",
    scenario:
      "Your company is launching a new biodegradable shoe. You need an initial concept for a short, engaging video series on TikTok and Instagram Reels targeting Gen Z (18-24 years old).",
    task: "Write a prompt to Gemini asking it to brainstorm three creative video concepts for the campaign. The concepts must be summarized in bullet points, and you must explicitly set the model's persona to 'a Gen Z social media manager' to ensure relevance.",
  },
};

// --- Prompt Scoring Logic ---

/**
 * Simulates scoring the user's prompt based on structure and keywords.
 * @param {string} prompt The user's input prompt.
 * @param {string} persona The selected persona.
 * @returns {{score: number, breakdown: Array<{item: string, points: number, max: number, recommendation: string}>, finalRecommendation: string}}
 */
const scorePrompt = (prompt, persona) => {
  const normalizedPrompt = prompt.toLowerCase();
  let score = 0;
  let breakdown = [];
  let finalRecommendation =
    "This is a great start! Review the suggestions below to refine your prompt.";

  // 1. ROLE & CLARITY (Max 30 pts)
  let rolePoints = 0;
  let roleRec =
    "Try to explicitly define a persona for Gemini (e.g., 'Act as a [role]' or 'You are a [role]') to anchor the response.";
  const hasRole =
    normalizedPrompt.includes("act as") ||
    normalizedPrompt.includes("you are a");

  if (persona === "IT" && normalizedPrompt.includes("cloud architect")) {
    rolePoints += 30; // Direct hit for IT task
    roleRec =
      "Excellent use of the 'Senior Cloud Architect' persona as required by the task.";
  } else if (
    persona === "Marketing" &&
    normalizedPrompt.includes("gen z social media manager")
  ) {
    rolePoints += 30; // Direct hit for Marketing task
    roleRec =
      "Perfectly included the 'Gen Z social media manager' persona as requested.";
  } else if (hasRole) {
    rolePoints += 20; // General role definition
    roleRec =
      "Good! You defined a role. Now ensure it's the *most relevant* one for the task.";
  }
  breakdown.push({
    item: "Role Definition",
    points: rolePoints,
    max: 30,
    recommendation: roleRec,
  });
  score += rolePoints;

  // 2. CONTEXT & GOAL (Max 30 pts)
  let contextPoints = 0;
  let contextRec =
    "Make the ultimate goal clearer. Use imperative verbs (Generate, List, Draft, Summarize).";

  // Check for goal clarity (imperative verbs)
  const hasGoalVerb =
    normalizedPrompt.includes("generate") ||
    normalizedPrompt.includes("list") ||
    normalizedPrompt.includes("draft") ||
    normalizedPrompt.includes("summarize");
  if (hasGoalVerb) {
    contextPoints += 15;
    contextRec = "Goal is clear with an imperative verb (Generate/List/Draft).";
  }

  // Check for context/scenario inclusion (mentioning the problem)
  const hasScenarioContext =
    normalizedPrompt.includes("turnover") ||
    normalizedPrompt.includes("legacy application") ||
    normalizedPrompt.includes("manufacturing") ||
    normalizedPrompt.includes("biodegradable shoe");
  if (hasScenarioContext) {
    contextPoints += 15;
    contextRec +=
      " You included key scenario context, which is crucial for grounded answers.";
  } else if (hasGoalVerb) {
    contextRec +=
      " Now, ensure you provide the necessary background context from the scenario!";
  } else {
    contextRec =
      "You need both a clear verb/goal AND the necessary scenario context.";
  }
  breakdown.push({
    item: "Goal and Context",
    points: contextPoints,
    max: 30,
    recommendation: contextRec,
  });
  score += contextPoints;

  // 3. FORMAT & CONSTRAINTS (Max 25 pts)
  let formatPoints = 0;
  let formatRec =
    "The prompt lacks clear constraints on output format and specific requirements.";

  // Check for specific required formats
  const isHRFormatted =
    persona === "HR" && normalizedPrompt.includes("json array");
  const isITFormatted =
    persona === "IT" &&
    normalizedPrompt.includes("numbered list") &&
    normalizedPrompt.includes("formal");
  const isSalesFormatted =
    persona === "Sales" &&
    normalizedPrompt.includes("4-paragraph") &&
    normalizedPrompt.includes("cta");
  const isMarketingFormatted =
    persona === "Marketing" && normalizedPrompt.includes("bullet points");

  if (
    isHRFormatted ||
    isITFormatted ||
    isSalesFormatted ||
    isMarketingFormatted
  ) {
    formatPoints += 25;
    formatRec =
      "Fantastic! You included the required output format and structural constraints (JSON, numbered list, 4-paragraph, CTA, etc.).";
  } else if (
    normalizedPrompt.includes("format") ||
    normalizedPrompt.includes("list") ||
    normalizedPrompt.includes("json")
  ) {
    formatPoints += 15;
    formatRec =
      "You requested a format, but ensure it matches the *specific* format requested in the task (e.g., 'JSON array', '4-paragraph').";
  }
  breakdown.push({
    item: "Output Format & Constraints",
    points: formatPoints,
    max: 25,
    recommendation: formatRec,
  });
  score += formatPoints;

  // 4. TONE & REVIEW (Max 15 pts)
  let tonePoints = 0;
  let toneRec =
    "Specify the desired tone (e.g., friendly, urgent, professional). This helps the LLM choose its vocabulary.";

  // Check for required tone or general tone words
  const isITTone =
    persona === "IT" && normalizedPrompt.includes("strictly formal");
  const isSalesTone =
    persona === "Sales" && normalizedPrompt.includes("confident yet friendly");

  if (isITTone) {
    tonePoints += 15;
    toneRec =
      "You successfully specified the 'strictly formal' tone as required for the IT task.";
  } else if (isSalesTone) {
    tonePoints += 15;
    toneRec =
      "You successfully specified the 'confident yet friendly' tone as required for the Sales task.";
  } else if (
    normalizedPrompt.includes("tone") ||
    normalizedPrompt.includes("friendly") ||
    normalizedPrompt.includes("professional")
  ) {
    tonePoints += 10;
    toneRec =
      "You mentioned a tone! Make sure it aligns with the scenario's requirements (e.g., 'strictly formal' for risk assessment).";
  }
  breakdown.push({
    item: "Tone Specification",
    points: tonePoints,
    max: 15,
    recommendation: toneRec,
  });
  score += tonePoints;

  // Final summary recommendation based on total score
  const totalScore = Math.min(100, Math.max(0, score));

  if (totalScore >= 90) {
    finalRecommendation =
      "Expert Level! Your prompt is detailed, structured, and includes all necessary constraints. This will yield highly accurate, usable results.";
  } else if (totalScore >= 70) {
    finalRecommendation =
      "Strong Prompt! You covered most of the bases. Focus on refining the format and making the persona more specific to achieve perfection.";
  } else if (totalScore >= 50) {
    finalRecommendation =
      "Good Effort. Your prompt is clear, but lacks the necessary structure (format, tone) that ensures a precise, useful output. Read the task requirements closely!";
  } else {
    finalRecommendation =
      "Needs significant improvement. Review the 'Role', 'Goal', and 'Format' sections. A better structured prompt guarantees better results.";
  }

  return { score: totalScore, breakdown, finalRecommendation };
};

// --- React Component ---

const App = () => {
  const [selectedPersona, setSelectedPersona] = useState(null);
  const [userPrompt, setUserPrompt] = useState("");
  const [scoreReport, setScoreReport] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [authStatus, setAuthStatus] = useState({
    userId: null,
    db: null,
    isReady: false,
  });

  // 1. Firebase Initialization and Authentication (REQUIRED BOILERPLATE)
  useEffect(() => {
    try {
      if (!firebaseConfig.apiKey) {
        console.warn(
          "Firebase configuration is missing or invalid. Operating without persistence."
        );
        setAuthStatus({ userId: null, db: null, isReady: true });
        return;
      }

      const app = initializeApp(firebaseConfig);
      const auth = getAuth(app);
      const db = getFirestore(app);

      // Set up authentication state listener
      const unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (!user) {
          // Sign in anonymously if no user is signed in
          await signInAnonymously(auth);
        }
        // Once auth state is settled, set the status
        setAuthStatus({
          userId: auth.currentUser?.uid || "anonymous",
          db,
          isReady: true,
        });
      });

      // Attempt to sign in with custom token if available
      const customToken =
        typeof __initial_auth_token !== "undefined"
          ? __initial_auth_token
          : null;
      if (customToken) {
        signInWithCustomToken(auth, customToken).catch((e) => {
          console.error("Error signing in with custom token:", e);
        });
      }

      // Cleanup listener on unmount
      return () => unsubscribe();
    } catch (e) {
      console.error("Error initializing Firebase:", e);
      setAuthStatus({ userId: null, db: null, isReady: true });
    }
  }, []);

  // Use useMemo to ensure the challenge data is only derived when selectedPersona changes
  const challenge = useMemo(
    () => CHALLENGES[selectedPersona] || null,
    [selectedPersona]
  );

  // Handler for persona selection
  const handlePersonaSelect = (persona) => {
    setSelectedPersona(persona);
    setScoreReport(null); // Clear previous report
    setUserPrompt("");
  };

  // Handler for prompt submission and scoring
  const handleSubmitPrompt = async (e) => {
    e.preventDefault();
    if (!userPrompt || !selectedPersona || isLoading) return;

    setIsLoading(true);

    // 1. Run client-side scoring logic
    const report = scorePrompt(userPrompt, selectedPersona);
    setScoreReport(report);

    // 2. Prepare and simulate the Gemini API call structure (for reference/compliance)
    const systemPrompt = `Analyze the following scenario and prompt, and generate content according to the prompt's instructions. Persona: ${selectedPersona}`;
    const userQuery = userPrompt;

    const payload = {
      contents: [{ parts: [{ text: userQuery }] }],
      tools: [{ google_search: {} }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
    };

    const apiUrl = `${API_BASE_URL}${MODEL_NAME}:generateContent?key=${apiKey}`;

    // --- Start Simulated API Call/Wait Time ---
    // In a real application, you would run the fetch request here.
    // We simulate the time delay and result structure.
    console.log("Simulating API call to:", apiUrl);
    // await fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

    // Simulate saving the result/score to Firestore (Private Data)
    if (
      authStatus.isReady &&
      authStatus.userId !== "anonymous" &&
      authStatus.db
    ) {
      try {
        const userId = authStatus.userId;
        const scoreRef = doc(
          collection(authStatus.db, `artifacts/${appId}/users/${userId}/scores`)
        );

        await setDoc(scoreRef, {
          persona: selectedPersona,
          prompt: userPrompt,
          score: report.score,
          timestamp: new Date(),
        });
        console.log("Score saved to Firestore successfully.");
      } catch (error) {
        console.error("Failed to save score to Firestore:", error);
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 1500)); // Simulate network latency

    setIsLoading(false);
  };

  const PersonaButton = ({ persona, current, onClick }) => (
    <button
      onClick={() => onClick(persona)}
      className={`px-6 py-3 rounded-xl transition-all duration-200 shadow-md text-sm font-semibold 
        ${
          current === persona
            ? "bg-purple-700 text-white shadow-lg transform scale-105"
            : "bg-white text-gray-800 hover:bg-purple-100 hover:shadow-lg"
        }`}
    >
      {persona}
    </button>
  );

  return (
    <div className="min-h-screen bg-gray-50 p-4 sm:p-8 font-['Inter']">
      <script src="https://cdn.tailwindcss.com"></script>
      <style>{`
        .score-bar { transition: width 1s ease-out; }
        .score-breakdown-card { animation: fadeIn 0.5s ease-out; }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
      `}</style>

      {/* Header and Auth Status */}
      <header className="text-center mb-8">
        <h1 className="text-4xl font-extrabold text-gray-900 mb-2">
          Prompt Challenge
        </h1>
        <p className="text-gray-600 text-lg">
          Master the art of prompt engineering for specific business roles.
        </p>
        <div className="mt-2 text-xs text-gray-500">
          {authStatus.isReady
            ? `User ID: ${authStatus.userId}`
            : "Authenticating..."}
        </div>
      </header>

      {/* Persona Selection */}
      <section className="max-w-4xl mx-auto mb-10 bg-white p-6 rounded-2xl shadow-xl">
        <h2 className="text-xl font-bold text-gray-800 mb-4">
          1. Select Your Persona
        </h2>
        <div className="flex flex-wrap justify-center space-x-3 space-y-3 sm:space-y-0">
          {Object.keys(CHALLENGES).map((p) => (
            <PersonaButton
              key={p}
              persona={p}
              current={selectedPersona}
              onClick={handlePersonaSelect}
            />
          ))}
        </div>
      </section>

      {/* Challenge Display and Prompt Input */}
      {challenge && (
        <section className="max-w-4xl mx-auto bg-white p-6 rounded-2xl shadow-xl mb-10 score-breakdown-card">
          <h2 className="text-xl font-bold text-purple-700 mb-4">
            {challenge.title}
          </h2>

          <div className="mb-6">
            <h3 className="text-lg font-semibold text-gray-700 mb-2">
              Scenario:
            </h3>
            <p className="p-4 bg-purple-50 border-l-4 border-purple-500 rounded-lg text-gray-700">
              {challenge.scenario}
            </p>
          </div>

          <div className="mb-8">
            <h3 className="text-lg font-semibold text-gray-700 mb-2">
              Prompt Task:
            </h3>
            <p className="p-4 bg-red-50 border-l-4 border-red-500 rounded-lg font-mono text-sm text-gray-800">
              {challenge.task}
            </p>
          </div>

          <form onSubmit={handleSubmitPrompt}>
            <h3 className="text-lg font-semibold text-gray-700 mb-2">
              2. Submit Your Prompt:
            </h3>
            <textarea
              value={userPrompt}
              onChange={(e) => setUserPrompt(e.target.value)}
              rows="6"
              placeholder={`Write your prompt for the ${selectedPersona} task here...`}
              className="w-full p-4 border border-gray-300 rounded-xl focus:ring-purple-500 focus:border-purple-500 transition duration-150 resize-none"
              required
            ></textarea>
            <button
              type="submit"
              disabled={isLoading || !userPrompt}
              className={`w-full mt-4 py-3 rounded-xl font-bold text-white transition-colors duration-200 
                ${
                  isLoading || !userPrompt
                    ? "bg-gray-400 cursor-not-allowed"
                    : "bg-purple-600 hover:bg-purple-700 shadow-md hover:shadow-lg"
                }`}
            >
              {isLoading ? (
                <div className="flex items-center justify-center">
                  <svg
                    className="animate-spin -ml-1 mr-3 h-5 w-5 text-white"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    ></circle>
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    ></path>
                  </svg>
                  Analyzing Prompt...
                </div>
              ) : (
                "Score and Analyze Prompt"
              )}
            </button>
          </form>
        </section>
      )}

      {/* Score Report Display */}
      {scoreReport && (
        <section className="max-w-4xl mx-auto bg-white p-6 rounded-2xl shadow-xl score-breakdown-card">
          <h2 className="text-2xl font-bold text-green-600 mb-6 border-b pb-2">
            3. Prompt Analysis Report
          </h2>

          <div className="flex flex-col sm:flex-row justify-between items-center mb-6">
            <div className="text-center sm:text-left mb-4 sm:mb-0">
              <p className="text-lg font-semibold text-gray-700">
                Overall Score:
              </p>
              <p className="text-6xl font-extrabold text-green-600">
                {scoreReport.score}
                <span className="text-xl text-gray-500">/100</span>
              </p>
            </div>
            <div className="w-full sm:w-2/3">
              <div className="h-4 bg-gray-200 rounded-full overflow-hidden mb-2">
                <div
                  className="score-bar h-full bg-green-500"
                  style={{ width: `${scoreReport.score}%` }}
                ></div>
              </div>
              <p className="text-sm font-medium text-gray-700 p-3 bg-blue-50 border-l-4 border-blue-500 rounded-lg">
                <span className="font-bold">Recommendation:</span>{" "}
                {scoreReport.finalRecommendation}
              </p>
            </div>
          </div>

          <h3 className="text-xl font-bold text-gray-800 mb-4 pt-4 border-t">
            Score Breakdown
          </h3>
          <div className="space-y-4">
            {scoreReport.breakdown.map((item, index) => (
              <div
                key={index}
                className="p-4 bg-gray-50 rounded-xl border border-gray-200"
              >
                <div className="flex justify-between items-center mb-2">
                  <span className="font-semibold text-gray-700">
                    {item.item}
                  </span>
                  <span className="font-bold text-lg text-purple-600">
                    {item.points}/{item.max} Pts
                  </span>
                </div>
                <div className="h-2 bg-gray-200 rounded-full">
                  <div
                    className="score-bar h-full bg-purple-500"
                    style={{ width: `${(item.points / item.max) * 100}%` }}
                  ></div>
                </div>
                <p className="mt-3 text-sm text-gray-600 border-t pt-2">
                  <span className="font-medium text-gray-800">
                    Improvement Tip:
                  </span>{" "}
                  {item.recommendation}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default App;
