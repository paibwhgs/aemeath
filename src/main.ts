import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { LogicalSize } from "@tauri-apps/api/window";
import { runtime } from "./live2d/runtime";
import { spriteRenderer } from "./sprite-renderer";
import { ProactiveEngine } from "./engine/proactive";
import { EmotionSystem } from "./engine/emotion";
import { BehaviorEngine } from "./engine/behavior";
import { BubbleManager } from "./components/Bubble";
import { interaction } from "./engine/interaction";

const proactive = new ProactiveEngine();
const emotion = new EmotionSystem();
const behavior = new BehaviorEngine({
  state: { isOnGround: true, isOnWall: false, isOnCeiling: false },
} as any);
const bubble = new BubbleManager();

function getPetBounds(): { x: number; y: number; width: number; height: number } {
  try {
    return spriteRenderer.getBounds();
  } catch {
    return { x: 0, y: 0, width: 384, height: 416 };
  }
}

// ---- Emotion emoji map ----

const EMOTION_EMOJIS: Record<string, string> = {
  neutral: "😶", happy: "😊", excited: "🤩", sleepy: "😴",
  sad: "😢", curious: "🤔", frustrated: "😤", surprised: "😲"
};

function showEmotionEmoji(emotion: string): void {
  const emoji = EMOTION_EMOJIS[emotion] || "😶";

  const el = document.createElement("div");
  el.textContent = emoji;
  el.style.cssText = `
    position: fixed; left: 50%; top: 60%; transform: translate(-50%, -50%);
    font-size: 24px; z-index: 10001; pointer-events: none;
    opacity: 1; transition: all 1.5s ease-out;
  `;
  document.body.appendChild(el);

  requestAnimationFrame(() => {
    el.style.opacity = "0";
    el.style.transform = "translate(-50%, calc(-50% - 40px))";
  });

  setTimeout(() => el.remove(), 1600);
}

// ---- Bond level tracking ----

let bondLevel = 0;
(window as any).__aemeath_bond = bondLevel;

function increaseBond(amount: number): void {
  const prev = bondLevel;
  bondLevel = Math.min(100, bondLevel + amount);
  (window as any).__aemeath_bond = bondLevel;

  if (prev < 25 && bondLevel >= 25) {
    showEmotionEmoji("😊");
    bubble.showMessage("嘿嘿，我们越来越熟了呢～", { duration: 4000 });
  }
  if (prev < 50 && bondLevel >= 50) {
    showEmotionEmoji("🥰");
    spriteRenderer.playState("wave");
    bubble.showMessage("好开心！已经是最好的朋友啦！", { duration: 5000 });
  }
  if (prev < 80 && bondLevel >= 80) {
    showEmotionEmoji("💖");
    spriteRenderer.playState("wave");
    bubble.showMessage("最喜欢和你一起写代码了！", { duration: 5000 });
  }
  if (prev < 100 && bondLevel >= 100) {
    showEmotionEmoji("✨");
    spriteRenderer.playState("wave");
    emotion.setEmotion("excited");
    bubble.showMessage("满好感啦！你是世界上最棒的伙伴！🎉", { duration: 6000 });
  }
}

async function handleDrop(paths: string[]): Promise<void> {
  try {
    spriteRenderer.playState("attention");
  } catch {}

  for (const path of paths) {
    const name = path.split("/").pop() || path;

    try {
      const { stat, readTextFile } = await import("@tauri-apps/plugin-fs");
      const info = await stat(path);

      if (info.isDirectory) {
        delete (window as any).__aemeath_drop_context;
        (window as any).__aemeath_project_dir = path;

        await fetch("http://127.0.0.1:23333/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            state: "idle",
            session_id: "drop",
            event: "SessionStart",
            agent_id: "opencode",
            cwd: path,
          }),
        });
        bubble.showMessage(`了解~ 切换到 **${name}** ✨`, { duration: 4000 });
      } else {
        const ext = name.split(".").pop()?.toLowerCase();
        if (ext && ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tiff", "svg"].includes(ext)) {
          bubble.showMessage("这是图片呀～我现在用的是纯文本模型，还看不懂图 😅 换个代码文件试试？", { duration: 6000 });
          continue;
        }
        let content = await readTextFile(path);
        if (content.length > 500) {
          content = content.substring(0, 500) + "...";
        }
        (window as any).__aemeath_drop_context = { path, name, content };
        bubble.showMessage(`收到 **${name}**，我看看... 📖`, { duration: 3000 });
      }
    } catch {
      bubble.showMessage("嗯... 这个文件我看不了 😅", { duration: 3000 });
    }
  }
}

async function init(): Promise<void> {
  const canvas = document.getElementById("pixi-canvas") as HTMLCanvasElement | null;
  if (!canvas) {
    console.error("Canvas element #pixi-canvas not found");
    return;
  }

  const modelEnv = import.meta.env.VITE_LIVE2D_MODEL_PATH as string | undefined;
  const storedPath = localStorage.getItem("aemeath_model_path");
  const modelPath = modelEnv || storedPath || null;

  let useLive2D = false;

  if (modelPath && modelPath.length > 0) {
    try {
      await runtime.init(canvas);
      await runtime.loadModel(modelPath);

      const motions = runtime.getAvailableMotions();
      const expressions = runtime.getAvailableExpressions();
      console.log("[aemeath] Live2D runtime initialized", {
        width: runtime.getApp()?.screen.width,
        height: runtime.getApp()?.screen.height,
        model: { motions, expressions },
      });

      useLive2D = true;
    } catch (error) {
      console.warn("[aemeath] Failed to initialize Live2D runtime, falling back to sprite renderer:", error);
    }
  }

  if (!useLive2D) {
    try {
      await spriteRenderer.init(canvas, "/spritesheet.png");
      console.log("[aemeath] Sprite renderer active — no Live2D model configured", {
        states: spriteRenderer.getAvailableStates(),
      });
    } catch (error) {
      console.error("Failed to initialize sprite renderer:", error);
      return;
    }
  }

  // ---- Resize Tauri window to fit pet ----
  try {
    const appWindow = getCurrentWebviewWindow();
    await appWindow.setSize(new LogicalSize(420, 400));
    console.log("[aemeath] Window resized to 420x400");
  } catch (e) {
    console.warn("[aemeath] Window resize failed:", e);
  }

  // ---- Pet bounds for bubble positioning ----
  bubble.setPetBounds(getPetBounds());

  // ---- Emotion + Behavior + Proactive integration ----

  // Idle posture cycle (walk → sit → look → sleep cycle)
  let idlePostureIdx = 0;
  const idlePostures = ["idle", "look", "sit", "walk_right", "sleep_pet", "idle", "walk_left"];

  // Every 2 minutes: change idle posture
  setInterval(() => {
    const currentEmotion = emotion.getCurrentEmotion();

    // Skip posture cycle if emotion is active (let emotion animation play)
    if (currentEmotion !== "neutral") {
      console.log("[aemeath] emotion active, skipping posture cycle");
      return;
    }

    const action = proactive.tick();
    if (action) {
      console.log("[aemeath] proactive tick:", action.type, action.message ?? "");
    }

    const state = spriteRenderer.getCurrentState();
    console.log("[aemeath] posture check - current state:", state);
    if (["idle", "sleeping", "look", "walk_right", "walk_left", "sit", "sleep_pet"].includes(state)) {
      idlePostureIdx = (idlePostureIdx + 1) % idlePostures.length;
      const posture = idlePostures[idlePostureIdx];
      console.log("[aemeath] idle posture:", posture);
      spriteRenderer.playState(posture);
    } else {
      console.log("[aemeath] posture SKIP - not idle:", state);
    }
  }, 90000); // 1.5 min - posture

  // Every 5 minutes: emotion change + bubble message
  let previousEmotion = "neutral";

  setInterval(() => {
    const action = proactive.tick();

    // Feed emotion accumulation
    emotion.tick(300000);
    const currentEmotion = emotion.getCurrentEmotion();
    console.log("[aemeath] emotion tick - meter:", emotion.getEmotionMeter(), "current:", currentEmotion);

    // Show emoji bubble when emotion changes
    if (currentEmotion !== previousEmotion && currentEmotion !== "neutral") {
      showEmotionEmoji(currentEmotion);
    }
    previousEmotion = currentEmotion;

    // Feed behavior engine with current emotion
    behavior.setEmotion(currentEmotion);

    if (currentEmotion !== "neutral") {
      const emotionSprites: Record<string, string> = {
        happy: "wave",
        excited: "walk_right",
        sleepy: "sleep_pet",
        sad: "idle",
        curious: "look",
        frustrated: "idle",
        surprised: "wave",
      };
      const spriteState = emotionSprites[currentEmotion] || "idle";
      spriteRenderer.playState(spriteState);
      console.log("[aemeath] emotion:", currentEmotion, "→", spriteState);
    }

      if (action?.message && !(window as any).__aemeath_chatting) {
        bubble.showMessage(action.message, { duration: 8000 });
      increaseBond(2);
    }
  }, 180000); // 3 min - emotion

  // Every 10 minutes: random chat message
  setInterval(() => {
    const thoughts = [
      "你在做什么呢？",
      "代码写累了就休息一下吧~",
      "要我帮你看看代码吗？",
      "今天天气不错呢！",
      "我又学会新东西了！",
    ];
    const msg = thoughts[Math.floor(Math.random() * thoughts.length)];
    if (!(window as any).__aemeath_chatting) {
      bubble.showMessage(msg, { duration: 6000 });
    }
  }, 240000); // 4 min - random chat

  // Initial tick after 30s — kickstart emotion accumulation
  setTimeout(() => {
    const action = proactive.tick();
    emotion.tick(30000);
    if (action?.message && !(window as any).__aemeath_chatting) {
      bubble.showMessage(action.message, { duration: 6000 });
    }
  }, 30_000);

  // ---- Chat input (hidden by default, shown on pet click) ----
  const chatInput = document.createElement("input");
  chatInput.type = "text";
  chatInput.placeholder = "问问爱弥斯...";
  chatInput.style.cssText = `
    position: fixed; bottom: 50px; left: 50%; transform: translateX(-50%);
    width: 200px; padding: 8px 12px; border-radius: 16px; border: 2px solid #6366f1;
    background: rgba(30,30,30,0.9); color: #e0e0e0; font-size: 13px;
    outline: none; z-index: 10000; display: none;
    -webkit-app-region: no-drag;
  `;
  document.body.appendChild(chatInput);

  chatInput.addEventListener("keydown", async (e) => {
    if (e.key === "Enter" && chatInput.value.trim()) {
      const text = chatInput.value.trim();
      chatInput.value = "";
      chatInput.style.display = "none";

      (window as any).__aemeath_chatting = true;

      const dropCtx = (window as any).__aemeath_drop_context;
      let fullMessage = text;
      if (dropCtx) {
        fullMessage = `[用户拖放了文件: ${dropCtx.name}]\n内容摘要: ${dropCtx.content}\n\n用户消息: ${text}`;
        delete (window as any).__aemeath_drop_context;
      }

      // Detect "what's in my project" type questions
      const fsKeywords = ["项目", "文件", "目录", "文件夹", "workspace", "有什么", "里面", "结构"];
      const wantsFsInfo = fsKeywords.some(kw => text.includes(kw));

      if (wantsFsInfo && !dropCtx) {
        const projectDir = (window as any).__aemeath_project_dir;
        if (!projectDir) {
          bubble.showMessage("嗯... 我还不知道当前项目是什么呢～ 把文件夹拖到我身上，我就知道啦！📂", { duration: 5000 });
          return;
        }
        try {
          const { readDir } = await import("@tauri-apps/plugin-fs");
          const entries = await readDir(projectDir);
          const listing = entries.slice(0, 20).map(e =>
            `${e.isDirectory ? '📁' : '📄'} ${e.name}`
          ).join("\n");
          fullMessage = `[当前项目: ${projectDir}]\n目录内容:\n${listing}\n\n用户问题: ${text}`;
        } catch {
          // Fallback: no fs access
        }
      }

      // Show user message in bubble immediately
      bubble.showMessage(text, { duration: 3000, speed: 40 });

      // Show loading state while waiting for LLM
      bubble.showLoading();
      try {
        spriteRenderer.playState("thinking");
      } catch {}

      console.log("[aemeath] chat sending:", fullMessage.substring(0, 80));
      try {
        const res = await fetch("http://127.0.0.1:23333/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message: fullMessage }),
        });
        console.log("[aemeath] chat response:", res.status);
        if (res.ok) {
          const data = await res.json();
          console.log("[aemeath] chat data:", data);
          const responseText = data.response || "嗯嗯~";
          emotion.onAIResponse(responseText.length);
          bubble.showResponse(responseText);
          increaseBond(10);
          setTimeout(() => {
            (window as any).__aemeath_chatting = false;
          }, 8000);
          try {
            spriteRenderer.playState("attention");
            setTimeout(() => spriteRenderer.playState("idle"), 6000);
          } catch {}
        } else {
          (window as any).__aemeath_chatting = false;
          console.warn("[aemeath] chat failed:", res.status);
          bubble.hideLoading();
          bubble.showMessage("（思考中...）", { duration: 3000 });
          try {
            spriteRenderer.playState("idle");
          } catch {}
        }
      } catch {
        (window as any).__aemeath_chatting = false;
        console.warn("[aemeath] chat fetch error: no server");
        // No server endpoint yet — just echo
        bubble.hideLoading();
        setTimeout(() => {
          bubble.showMessage("好哦！你说「" + text + "」我记住了~", { duration: 5000 });
        }, 1500);
      }
    }
    if (e.key === "Escape") {
      chatInput.style.display = "none";
    }
  });

  document.addEventListener("mousedown", (e) => {
    if (e.button === 0) {
      try { getCurrentWebviewWindow().startDragging(); } catch {}
    }
  });

  interaction.init(canvas, {
    onDoubleClick: () => {
      bubble.showHistoryPanel();
    },
    onClick: (_area) => {
      increaseBond(5);
      emotion.onInteraction();
      proactive.onUserEngaged();
      bubble.hide();
      chatInput.style.display = "block";
      chatInput.focus();
    },
    onHoverChange: (hovering) => {
      if (hovering) {
        const hoverInterval = setInterval(() => {
          increaseBond(1);
        }, 10000);
        (window as any).__aemeath_hoverTimer = hoverInterval;
      } else {
        const timer = (window as any).__aemeath_hoverTimer;
        if (timer) clearInterval(timer);
      }
    },
  });

  // ---- Tauri event listener ----
  try {
    const unlisten = await listen<string>("state-change", (event) => {
      const state = event.payload;
      console.log("[aemeath] state-change received:", state);

      // Reset idle/coding timers — agent is active when state is processing
      const isIdle =
        state === "Idle" || state === "Sleeping" || state === "Attention";
      if (isIdle) {
        proactive.setIdleStart(Date.now());
      } else {
        proactive.setIdleStart(null);
        proactive.setCodingDuration(0);
        // Agent is working — feed emotion accumulation
        emotion.tick(30000);
      }

      if (useLive2D) {
        runtime.playState(state);
      } else {
        spriteRenderer.playState(state);
      }
    });

    console.log("[aemeath] Tauri event listener registered");

    const unlistenDrop = await listen<any>("tauri://drag-drop", (event) => {
      const paths: string[] = event.payload?.paths || [];
      if (paths.length === 0) return;
      handleDrop(paths);
    });

    console.log("[aemeath] Drag-drop listener registered");
  } catch (e) {
    console.warn("[aemeath] Tauri listen failed, trying fallback:", e);

    // Fallback: poll for server reachability
    setInterval(async () => {
      try {
        await fetch("http://127.0.0.1:23333/status");
      } catch {}
    }, 5000);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    void init();
  });
} else {
  void init();
}
