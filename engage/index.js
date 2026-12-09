// Engage: the teacher's Chat and Class Tools pages. app.js tells this module
// which class is open and who is in it; everything else lives here.
import { createChat } from "./chat.js";
import { createClassTools } from "./class-tools.js";

export function createEngage({ db, toast, askText }) {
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

  document.addEventListener("visibilitychange", () => {
    if (activeTab === "chat") chat.onShow();
  });

  return {
    // classId of the one open class, or "" when none (or several) are open.
    setClass(classId) {
      chat.setClass(classId);
      tools.setClass(classId);
    },
    // roster: [{ id, name, online }] for one class, or null for "several classes".
    setRoster(roster, classroom) {
      chat.setRoster(roster, classroom);
      tools.setRoster(roster, classroom);
    },
    onTab(tabName) {
      activeTab = tabName;
      if (tabName === "chat") chat.onShow();
    },
    openChat(studentId) {
      chat.open(studentId);
    }
  };
}
