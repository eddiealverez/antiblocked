// The teacher AI tools. Shared by the dashboard (which draws the forms) and the
// server (web/api/_lib/teacher-ai-core.js, which writes the prompts). The server
// only ever runs a tool from this list, with the fields listed here, so the
// browser can't send its own instructions to the model.
//
// output: "text"   → the model writes Markdown
//         "lesson" → the model writes slides that can be saved to Lessons

const GRADES = ["K", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "College"];
const grade = { key: "grade", label: "Grade", type: "select", options: GRADES, value: "6" };
const subject = { key: "subject", label: "Subject", type: "text", placeholder: "e.g. Science", max: 80 };
const topic = (placeholder = "e.g. The water cycle") => ({ key: "topic", label: "Topic", type: "text", placeholder, required: true, max: 200 });
const notes = { key: "notes", label: "Anything else (optional)", type: "textarea", placeholder: "Standards, things to include or avoid…", max: 1500 };
const studentWork = (label = "Student writing") => ({ key: "work", label, type: "textarea", placeholder: "Paste the work here. Emails, phone numbers and ID numbers are removed before it's sent; leave out the student's name.", required: true, max: 8000, rows: 9, studentData: true });

export const AI_GROUPS = [
  { id: "plan", label: "Plan" },
  { id: "assess", label: "Assess" },
  { id: "differentiate", label: "Differentiate" },
  { id: "feedback", label: "Grade & feedback" },
  { id: "communicate", label: "Communicate" },
  { id: "class", label: "Your class" }
];

export const AI_TOOLS = [
  {
    id: "lesson", group: "plan", icon: "slides", output: "lesson",
    name: "Lesson builder", blurb: "A ready-to-present slide lesson with questions, saved to Lessons.",
    fields: [topic(), grade, subject, { key: "slides", label: "Slides", type: "select", options: ["6", "8", "10", "12", "15"], value: "8" }, notes],
    prompt: "Build an interactive slide lesson. Start with a hook, teach in short info slides, and check understanding often with multiple choice, written answer and number questions. End with a short reflection question. Aim for the number of slides asked for."
  },
  {
    id: "quiz", group: "assess", icon: "choice", output: "lesson",
    name: "Quiz maker", blurb: "Multiple choice questions with answer keys, ready to present.",
    fields: [topic("e.g. Fractions: adding unlike denominators"), grade, { key: "count", label: "Questions", type: "select", options: ["5", "8", "10", "15", "20"], value: "8" }, { key: "level", label: "Difficulty", type: "select", options: ["Mixed", "Easier", "On grade level", "Challenge"], value: "Mixed" }, { key: "source", label: "Base it on this text (optional)", type: "textarea", max: 6000 }],
    prompt: "Write a quiz of multiple choice questions (type choice) with exactly 4 options each and the correct option marked. Make wrong options plausible, mistakes students really make. Start with one info slide naming the quiz. Write exactly the number of questions asked for."
  },
  {
    id: "exit", group: "assess", icon: "door", output: "lesson",
    name: "Bell ringer & exit ticket", blurb: "A quick warm-up or end-of-class check.",
    fields: [topic(), grade, { key: "kind", label: "Kind", type: "select", options: ["Exit ticket", "Bell ringer"], value: "Exit ticket" }],
    prompt: "Write a 3 to 4 question check for the start or end of class: one multiple choice question, one written answer question, and one confidence or reflection question. Keep it to five minutes."
  },
  {
    id: "unit", group: "plan", icon: "calendar",
    name: "Unit planner", blurb: "A day-by-day unit outline with goals and assessments.",
    fields: [topic("e.g. Ecosystems"), grade, subject, { key: "days", label: "Length", type: "select", options: ["1 week", "2 weeks", "3 weeks", "4 weeks"], value: "2 weeks" }, notes],
    prompt: "Plan a unit. Give: learning goals as 'I can' statements, key vocabulary, then a day-by-day table (day, focus, activity, check for understanding), and a summative assessment idea with how it is graded."
  },
  {
    id: "activities", group: "plan", icon: "sparkle",
    name: "Activity ideas", blurb: "Hands-on, group and game-style activities for a topic.",
    fields: [topic(), grade, { key: "time", label: "Time", type: "select", options: ["10 minutes", "20 minutes", "30 minutes", "A full class"], value: "20 minutes" }, notes],
    prompt: "Suggest 5 engaging classroom activities that fit the time given: a mix of hands-on, partner, whole-class and movement activities. For each: name, materials, steps, and what it teaches. No screens needed for at least two of them."
  },
  {
    id: "discussion", group: "plan", icon: "message",
    name: "Discussion questions", blurb: "Questions from recall to deep thinking, for a text or topic.",
    fields: [topic("e.g. Chapter 3 of Hatchet"), grade, { key: "source", label: "Text (optional)", type: "textarea", max: 6000 }],
    prompt: "Write discussion questions in three groups: understand (recall), think (analysis and inference) and connect (opinion, real life, other texts). 4 per group. Add 2 sentence starters students can use to respond to classmates."
  },
  {
    id: "vocab", group: "plan", icon: "book",
    name: "Vocabulary list", blurb: "Key words with kid-friendly definitions and examples.",
    fields: [topic(), grade, { key: "count", label: "Words", type: "select", options: ["8", "10", "15", "20"], value: "10" }, { key: "source", label: "From this text (optional)", type: "textarea", max: 6000 }],
    prompt: "Make a vocabulary list as a table: word, kid-friendly definition, example sentence, and a quick memory tip. Then add a 5-question matching practice with an answer key."
  },
  {
    id: "sub", group: "plan", icon: "clipboard",
    name: "Sub plans", blurb: "Clear plans a substitute can follow on their own.",
    fields: [{ key: "topic", label: "What the class is working on", type: "text", required: true, max: 200 }, grade, { key: "periods", label: "Schedule (optional)", type: "textarea", placeholder: "e.g. 1st period 8:00–8:50…", max: 1000 }, notes],
    prompt: "Write substitute teacher plans: a short welcome note, the schedule, a step-by-step plan for each class with timings, what students turn in, an early-finisher activity, and classroom routines. Use plain language a sub can follow without help."
  },
  {
    id: "rubric", group: "feedback", icon: "grid",
    name: "Rubric generator", blurb: "A clear scoring rubric for any assignment.",
    fields: [{ key: "topic", label: "Assignment", type: "text", placeholder: "e.g. Persuasive essay on school uniforms", required: true, max: 200 }, grade, { key: "scale", label: "Scale", type: "select", options: ["4 levels", "3 levels", "5 levels"], value: "4 levels" }, notes],
    prompt: "Write a rubric as a Markdown table. Rows are 4 to 6 criteria; columns are the score levels from highest to lowest, each cell describing what that looks like. Add a student-friendly checklist version below it."
  },
  {
    id: "feedback", group: "feedback", icon: "pencil",
    name: "Writing feedback", blurb: "Kind, specific feedback on a student's work.",
    fields: [studentWork(), grade, { key: "assignment", label: "Assignment or rubric (optional)", type: "textarea", max: 3000 }, { key: "tone", label: "Written to", type: "select", options: ["The student", "Me (the teacher)"], value: "The student" }],
    prompt: "Give feedback on the student's work: 2 specific strengths with quotes from the work, 2 next steps that say exactly what to change and how, and one question that pushes their thinking. Encouraging and honest. If a rubric is given, estimate a level for each criterion."
  },
  {
    id: "aicheck", group: "feedback", icon: "shield",
    name: "AI writing check", blurb: "Signs a piece may be AI-written, and questions to ask the student.",
    fields: [studentWork(), grade, { key: "sample", label: "Something they wrote in class (optional)", type: "textarea", placeholder: "Compare against a sample you know is theirs.", max: 4000, studentData: true }],
    prompt: "Review the student's work for signs it may have been written by AI. Be careful and fair: AI detection is unreliable and this must never be the only basis for a consequence. Give: a likelihood (Low, Medium or High) on its own line as 'Likelihood: …', the specific signals you see (and signals pointing the other way), how it compares to the in-class sample if given, and 4 friendly conference questions the teacher can ask so the student can show what they know."
  },
  {
    id: "comments", group: "feedback", icon: "students",
    name: "Report card comments", blurb: "Personal comments from a few notes about a student.",
    fields: [{ key: "notes", label: "Notes about the student", type: "textarea", placeholder: "e.g. strong reader, rushes math, kind to others, missing 3 assignments", required: true, max: 1500, studentData: true }, grade, { key: "length", label: "Length", type: "select", options: ["2 sentences", "3–4 sentences", "A paragraph"], value: "3–4 sentences" }],
    prompt: "Write 3 different report card comments from the notes. Start with a strength, name one goal with a concrete next step, and stay positive and professional. Use 'your child' or 'the student' instead of a name."
  },
  {
    id: "level", group: "differentiate", icon: "layers",
    name: "Text leveler", blurb: "Rewrite any text for a different reading level.",
    fields: [{ key: "source", label: "Text", type: "textarea", required: true, max: 8000, rows: 9 }, { key: "grade", label: "Rewrite for grade", type: "select", options: GRADES, value: "4" }, { key: "extras", label: "Add", type: "select", options: ["Nothing", "Key word glossary", "3 check questions", "Glossary and questions"], value: "Glossary and questions" }],
    prompt: "Rewrite the text for the reading level asked for. Keep every key fact and idea; use shorter sentences and simpler words; keep subject words but explain them. Then add the extras asked for."
  },
  {
    id: "differentiate", group: "differentiate", icon: "users",
    name: "Differentiate an activity", blurb: "Supports for IEP, 504, ELL and advanced learners.",
    fields: [{ key: "topic", label: "Activity or lesson", type: "textarea", required: true, max: 3000 }, grade, { key: "needs", label: "Students who need", type: "select", options: ["All of the below", "Extra support", "English learners", "IEP / 504 accommodations", "A challenge"], value: "All of the below" }],
    prompt: "Differentiate the activity. For each group asked for, give concrete changes: scaffolds, sentence frames, chunking, visuals, choices, extensions. Keep the same learning goal for everyone. Finish with 3 quick ways to check every student's progress."
  },
  {
    id: "translate", group: "communicate", icon: "globe",
    name: "Translate", blurb: "Translate a message or handout for families or English learners.",
    fields: [{ key: "source", label: "Text", type: "textarea", required: true, max: 6000, rows: 8 }, { key: "language", label: "Into", type: "select", options: ["Spanish", "Chinese (Simplified)", "Vietnamese", "Arabic", "Tagalog", "French", "Korean", "Russian", "Portuguese", "Haitian Creole", "Ukrainian", "Somali"], value: "Spanish" }, { key: "simple", label: "Wording", type: "select", options: ["Keep the meaning exactly", "Simplify too"], value: "Keep the meaning exactly" }],
    prompt: "Translate the text into the language asked for. Keep names, dates, times and links exactly as written. Write only the translation, then one line in English noting anything that was hard to translate."
  },
  {
    id: "email", group: "communicate", icon: "mail",
    name: "Family email", blurb: "A warm, clear message to families about anything.",
    fields: [{ key: "topic", label: "What it's about", type: "textarea", placeholder: "e.g. Missing work in science, meeting request next week", required: true, max: 1500, studentData: true }, { key: "tone", label: "Tone", type: "select", options: ["Warm", "Positive news", "Concerned but supportive", "Short reminder"], value: "Warm" }],
    prompt: "Write an email to a student's family. Give a subject line, then the email: clear about the reason, specific, supportive, with one concrete next step and an invitation to reply. Under 180 words. Use [Student] and [Teacher] where names go."
  },
  {
    id: "newsletter", group: "communicate", icon: "megaphone",
    name: "Class newsletter", blurb: "A weekly update for families from a few bullet points.",
    fields: [{ key: "topic", label: "This week", type: "textarea", placeholder: "What you learned, what's coming up, reminders…", required: true, max: 2000 }, grade],
    prompt: "Write a short, friendly class newsletter for families with headings: What we learned, Coming up, Reminders, and a Talk about it at home question. Use bullet points."
  },
  {
    id: "insights", group: "class", icon: "chart", needsClass: true,
    name: "Class insights", blurb: "A summary of what your open class is doing right now.",
    fields: [{ key: "focus", label: "Look for", type: "select", options: ["Everything", "Who needs help", "Off-task browsing", "AI use"], value: "Everything" }],
    prompt: "You get a snapshot of the class: each student (as S1, S2…), whether they are online, the site they are on, how many blocked sites they tried today and AI alerts. Summarize: how the class is doing overall, which students need a check-in and why, and 3 suggested next moves for the teacher. Refer to students only by their S-number. Don't guess about anything not in the snapshot."
  },
  {
    id: "ask", group: "class", icon: "sparkle", chat: true,
    name: "Ask the teaching assistant", blurb: "Chat about anything: ideas, wording, classroom management.",
    fields: []
  }
];

export const AI_TOOL_BY_ID = Object.fromEntries(AI_TOOLS.map((tool) => [tool.id, tool]));

// Slide types the AI may write. Matches lesson-results.js SLIDE_TYPES (no drawing or dots).
export const AI_SLIDE_TYPES = ["content", "choice", "text", "number"];

// Removes contact details and ID numbers from student work before it leaves the page.
// Returns { text, removed }.
export function scrubStudentData(input) {
  let removed = 0;
  const swap = (label) => () => { removed += 1; return label; };
  const text = String(input || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, swap("[email]"))
    .replace(/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, swap("[phone]"))
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, swap("[id]"))
    .replace(/\b(?:student\s*)?(?:id|#)\s*[:#]?\s*\d{4,}\b/gi, swap("[id]"))
    .replace(/\b\d{6,}\b/g, swap("[id]"))
    .replace(/\b\d{1,5}\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)*\s(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Blvd|Ct|Court|Way)\b\.?/g, swap("[address]"));
  return { text, removed };
}
