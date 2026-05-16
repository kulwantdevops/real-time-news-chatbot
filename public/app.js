const chatLog = document.querySelector("#chatLog");
const chatForm = document.querySelector("#chatForm");
const messageInput = document.querySelector("#messageInput");
const promptButtons = document.querySelectorAll(".prompt-chip");

const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Kolkata"
});

chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = messageInput.value.trim();
  if (!message) {
    return;
  }

  appendUserMessage(message);
  messageInput.value = "";
  const loadingMessage = appendLoadingMessage();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({ message })
    });
    const data = await response.json();

    loadingMessage.remove();

    if (!response.ok) {
      appendBotMessage(data.error || "Something went wrong while fetching live updates.");
      return;
    }

    appendBotMessage(data.answer, data.items || [], data.sources || []);
  } catch (error) {
    loadingMessage.remove();
    appendBotMessage(`I could not connect to the live update service. ${error.message}`);
  }
});

promptButtons.forEach((button) => {
  button.addEventListener("click", () => {
    messageInput.value = button.dataset.prompt;
    chatForm.requestSubmit();
  });
});

function appendUserMessage(text) {
  const message = document.createElement("article");
  message.className = "message user-message";
  message.innerHTML = `
    <div class="bubble">
      <p></p>
    </div>
  `;
  message.querySelector("p").textContent = text;
  chatLog.append(message);
  scrollToBottom();
}

function appendBotMessage(text, items = [], sources = []) {
  const message = document.createElement("article");
  message.className = "message bot-message";
  message.innerHTML = `
    <div class="avatar" aria-hidden="true">LP</div>
    <div class="bubble">
      <p></p>
    </div>
  `;

  message.querySelector("p").textContent = text;

  if (items.length) {
    const grid = document.createElement("div");
    grid.className = "story-grid";
    items.forEach((item) => grid.append(createStoryCard(item)));
    message.querySelector(".bubble").append(grid);
  }

  if (sources.length) {
    const meta = document.createElement("div");
    meta.className = "story-meta";
    meta.style.marginTop = "12px";
    meta.textContent = `Checked: ${sources.map((source) => source.name).join(", ")}`;
    message.querySelector(".bubble").append(meta);
  }

  chatLog.append(message);
  scrollToBottom();
}

function appendLoadingMessage() {
  const message = document.createElement("article");
  message.className = "message bot-message";
  message.innerHTML = `
    <div class="avatar" aria-hidden="true">LP</div>
    <div class="bubble" aria-label="Fetching updates">
      <div class="typing" aria-hidden="true">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  `;
  chatLog.append(message);
  scrollToBottom();
  return message;
}

function createStoryCard(item) {
  const card = document.createElement("article");
  card.className = "story-card";

  const link = document.createElement("a");
  link.href = item.link;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = item.title;
  card.append(link);

  const meta = document.createElement("div");
  meta.className = "story-meta";
  meta.textContent = `${item.source || item.sourceGroup || "Source"} - ${formatDate(item.publishedAt)}`;
  card.append(meta);

  if (item.summary) {
    const summary = document.createElement("p");
    summary.className = "story-summary";
    summary.textContent = item.summary;
    card.append(summary);
  }

  return card;
}

function formatDate(isoDate) {
  if (!isoDate) {
    return "time not listed";
  }
  return dateFormatter.format(new Date(isoDate));
}

function scrollToBottom() {
  chatLog.scrollTop = chatLog.scrollHeight;
}
