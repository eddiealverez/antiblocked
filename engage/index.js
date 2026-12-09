// Engage: the teacher's Chat, Class Tools and Lessons pages. app.js tells this module
// which class is open and who is in it; everything else lives here.
import { createChat } from "./chat.js";
import { createClassTools } from "./class-tools.js";
import { createLessons } from "./lessons.js";

export function createEngage({ db, toast, askText, getUid, getTeacherName }) {
  let activeTab = "";
  const chat = createChat({
    db,
    root: document.getElementById("chat-tab"),
    navBadge: document.getElementById("nav-chat-badge"),
    toast,
    askText,
    isVisible: () => activeTab === "chat" && document.visibilityState === "visible"
  });
  const tools = createClassTools({ db, root: document.getElementById("classtools-tab"), toast });
  const lessons = createLessons({ db, root: document.getElementById("lessons-tab"), toast, getUid, getTeacherName });

  document.addEventListener("visibilitychange", () => {
    if (activeTab === "chat") chat.onShow();
  });

  return {
    // classId of the one open class, or "" when none (or several) are open.
    setClass(classId) {
      chat.setClass(classId);
      tools.setClass(classId);
      lessons.setClass(classId);
    },
    // roster: [{ id, name, online }] for one class, or null for "several classes".
    setRoster(roster, classroom) {
      chat.setRoster(roster, classroom);
      tools.setRoster(roster, classroom);
      lessons.setRoster(roster);
    },
    onTab(tabName) {
      activeTab = tabName;
      if (tabName === "chat") chat.onShow();
      if (tabName === "lessons") lessons.onShow();
    },
    openChat(studentId) {
      chat.open(studentId);
    }
  };
}
