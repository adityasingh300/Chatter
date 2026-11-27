export class UIManager {
  constructor() {
    this.messagesElement = document.getElementById("messages");
    this.messagesLoading = document.getElementById("messages-loading");
    this.messageForm = document.getElementById("message-form");
    this.messageInput = document.getElementById("message-input");
    this.typingIndicator = document.getElementById("typing-indicator");
    this.emptyState = document.getElementById("empty-state");
    this.sendButton = this.messageForm.querySelector('button[type="submit"]');
    this.reconnectButton = document.getElementById("reconnect-button");
    this.connectionStatus = document.getElementById("connection-status");
    this.connectionText = document.getElementById("connection-text");
    this.usersList = document.getElementById("users-list");
    this.usersCountLabel = document.getElementById("users-count-label");
    this.channelsList = document.getElementById("channels-list");
    this.currentRoomTitle = document.getElementById("current-room-title");
    this.currentUserBadge = document.getElementById("current-user-badge");
    this.searchInput = document.getElementById("search-input");
    this.clearSearchBtn = document.getElementById("clear-search-btn");
    this.searchBanner = document.getElementById("search-banner");
    this.createChannelForm = document.getElementById("create-channel-form");
    this.newChannelInput = document.getElementById("new-channel-input");

    this.users = new Map();
    this.currentUsername = null;

    // Mobile menu elements
    this.mobileMenuButton = document.getElementById("mobile-menu-button");
    this.sidebar = document.getElementById("sidebar");
    this.closeIcon = document.getElementById("close-icon");
    this.menuIcon = document.getElementById("menu-icon");

    this.setupMobileMenu();

    // Settings modal elements
    this.settingsModal = document.getElementById("settings-modal");
    this.settingsButton = document.getElementById("settings-button");
    this.closeSettingsButton = document.getElementById("close-settings-modal");
    this.themeSelect = document.getElementById("theme-select");
    this.notificationSelect = document.getElementById("notification-select");
    this.soundSelect = document.getElementById("sound-select");
    this.saveSettingsButton = document.getElementById("save-settings-button");

    this.setupSettingsModal();

    const sanitizeSafeUrl = (raw) => {
      if (!raw || typeof raw !== "string") return "";
      const trimmed = raw.trim();
      if (trimmed.startsWith("/media/") || trimmed.startsWith("/public/")) {
        return encodeURI(trimmed);
      }
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          return parsed.toString();
        }
      } catch {
        return "";
      }
      return "";
    };

    const escapeAttr = (val) => this.escapeHtml(String(val || ""));

    marked.use({
      renderer: {
        html(token) {
          const raw = typeof token === "string" ? token : token?.text || "";
          return raw
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        },
        image(data) {
          const safeSrc = sanitizeSafeUrl(data.href || "");
          if (!safeSrc) return escapeAttr(data.text || "");
          return `<img
            src="${escapeAttr(safeSrc)}"
            alt="${escapeAttr(data.text || "")}"
            ${data.title ? `title="${escapeAttr(data.title)}"` : ""}
            class="w-80 h-60 bg-gray-500 animate-pulse"
            onload="this.classList.remove('w-80', 'h-60', 'bg-gray-500', 'animate-pulse')"
            loading="lazy"
          >`;
        },
        link(data) {
          const safeHref = sanitizeSafeUrl(data.href || "");
          const label = escapeAttr(data.text || safeHref);
          if (!safeHref) return label;
          return `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
        },
      },
      gfm: true,
      breaks: true,
    });

    this.setupTextareaAutoResize();

    this.messageInput.addEventListener("input", () => {
      this.updateSendButtonState();
    });
    this.updateSendButtonState();
  }

  escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  setCurrentUser(username) {
    this.currentUsername = username || null;
    if (this.currentUserBadge && username) {
      this.currentUserBadge.textContent = `@${username}`;
      this.currentUserBadge.classList.remove("hidden");
    }
  }

  setCurrentRoom(roomName) {
    if (this.currentRoomTitle) {
      this.currentRoomTitle.textContent = `#${roomName}`;
    }
  }

  renderChannels(rooms, activeRoom, onSelectRoom) {
    if (!this.channelsList) return;
    this.channelsList.innerHTML = "";
    for (const room of rooms) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `channel-item ${room.name === activeRoom ? "active" : ""}`;
      btn.title = room.description || `#${room.name}`;
      btn.textContent = `# ${room.name}`;
      btn.addEventListener("click", () => onSelectRoom(room.name));
      this.channelsList.appendChild(btn);
    }
  }

  clearMessages() {
    if (!this.messagesElement) return;
    const nodes = Array.from(this.messagesElement.children);
    for (const node of nodes) {
      if (node.id !== "empty-state") {
        node.remove();
      }
    }
    this.updateEmptyState();
  }

  setSearchBanner(query, count) {
    if (!this.searchBanner) return;
    if (!query) {
      this.searchBanner.classList.add("hidden");
      this.searchBanner.textContent = "";
      return;
    }
    this.searchBanner.classList.remove("hidden");
    this.searchBanner.textContent = `Showing ${count} search result(s) for "${query}"`;
  }

  updateConnectionStatus(status, message) {
    this.connectionText.textContent = message;
    this.reconnectButton.classList.toggle("hidden", status !== "disconnected");

    this.messageInput.disabled = status !== "connected";
    if (status === "connected") {
      this.updateSendButtonState();
    } else {
      this.sendButton.disabled = true;
      this.sendButton.classList.add("opacity-50");
    }

    switch (status) {
      case "connected":
        this.connectionStatus.className = "h-2 w-2 rounded-full bg-green-500";
        this.connectionText.className =
          "text-sm text-green-600 dark:text-green-400";
        break;
      case "connecting":
        this.connectionStatus.className = "h-2 w-2 rounded-full bg-yellow-500";
        this.connectionText.className =
          "text-sm text-yellow-600 dark:text-yellow-400";
        break;
      case "disconnected":
        this.connectionStatus.className = "h-2 w-2 rounded-full bg-red-500";
        this.connectionText.className =
          "text-sm text-red-600 dark:text-red-400";
        break;
    }
  }

  createMessageElement(msg) {
    const isBot = Boolean(msg.isBot || msg.is_bot);
    const isSelf =
      !isBot &&
      this.currentUsername &&
      msg.username === this.currentUsername;

    const messageElement = document.createElement("div");
    let extraClass = "";
    if (isBot) extraClass = "message-bot";
    else if (isSelf) extraClass = "message-own";

    messageElement.className =
      `bg-gray-50 dark:bg-gray-700 rounded-lg p-4 transition-colors duration-200 mb-4 last:mb-0 max-w-full overflow-auto ${extraClass}`;

    // Strip dangerous raw HTML tags before parsing Markdown
    const rawContent = String(msg.content ?? "");
    const safeMarkdown = rawContent
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
      .replace(/<(\/?(?:iframe|object|embed|style|form|input|svg|math)[^>]*)>/gi, "&lt;$1&gt;");

    const renderedContent = marked.parse(safeMarkdown);
    const safeUser = this.escapeHtml(msg.username || "Unknown");
    const badge = isBot
      ? `<span class="bot-badge">BOT</span>`
      : isSelf
        ? `<span class="self-badge">You</span>`
        : "";
    const timestamp = new Date(
      msg.created_at || msg.timestamp || new Date(),
    ).toLocaleTimeString();

    messageElement.innerHTML = `
      <div class="flex justify-between items-start">
        <span class="font-medium text-blue-600 dark:text-blue-400">${safeUser}${badge}</span>
        <span class="text-xs text-gray-500 dark:text-gray-400">${this.escapeHtml(timestamp)}</span>
      </div>
      <div class="mt-2 text-gray-800 dark:text-gray-200 inline-block w-full">${renderedContent}</div>
    `;
    return messageElement;
  }

  appendMessage(msg) {
    const wasAtBottom = this.isNearBottom();
    const messageElement = this.createMessageElement(msg);
    this.messagesElement.appendChild(messageElement);
    this.updateEmptyState();
    if (wasAtBottom) {
      this.scrollToBottom(true);
    }
  }

  updateTypingIndicator(message) {
    this.typingIndicator.textContent = message;
  }

  isNearBottom() {
    const threshold = 150;
    return (
      this.messagesElement.scrollHeight -
        this.messagesElement.scrollTop -
        this.messagesElement.clientHeight <=
      threshold
    );
  }

  scrollToBottom(smooth = false) {
    this.messagesElement.scrollTo({
      top: this.messagesElement.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  }

  updateEmptyState() {
    if (this.messagesElement.children.length === 1) {
      this.emptyState.classList.remove("hidden");
    } else {
      this.emptyState.classList.add("hidden");
    }
  }

  showLoadingState() {
    this.messagesElement.style.display = "none";
    this.messagesLoading.style.display = "flex";
  }

  hideLoadingState() {
    this.messagesLoading.style.display = "none";
    this.messagesElement.style.display = "block";
  }

  setupTextareaAutoResize() {
    this.messageInput.addEventListener("input", () => {
      this.messageInput.style.height = "auto";
      const maxHeight = 150;
      const newHeight = Math.min(this.messageInput.scrollHeight + 2, maxHeight);
      this.messageInput.style.height = newHeight + "px";
    });
  }

  setupMobileMenu() {
    this.mobileMenuButton.addEventListener("click", () => {
      this.sidebar.classList.toggle("-translate-x-full");
      this.mobileMenuButton.classList.toggle("translate-x-48");
      this.closeIcon.classList.toggle("hidden");
      this.menuIcon.classList.toggle("hidden");
    });

    document.addEventListener("click", (e) => {
      if (
        window.innerWidth < 1024 &&
        !this.sidebar.contains(e.target) &&
        !this.mobileMenuButton.contains(e.target) &&
        !this.sidebar.classList.contains("-translate-x-full")
      ) {
        this.sidebar.classList.add("-translate-x-full");
      }
    });
  }

  setupSettingsModal() {
    this.settingsButton.addEventListener("click", () => {
      this.settingsModal.classList.remove("hidden");
      document.body.style.overflow = "hidden";
    });
    this.closeSettingsButton.addEventListener("click", () => {
      this.settingsModal.classList.add("hidden");
      document.body.style.overflow = "";
    });
    this.settingsModal.addEventListener("click", (e) => {
      if (e.target === this.settingsModal) {
        this.settingsModal.classList.add("hidden");
        document.body.style.overflow = "";
      }
    });
  }

  setSettings(settings) {
    this.themeSelect.value = settings.theme;
    this.notificationSelect.value = settings.notifications;
    this.soundSelect.value = settings.sound;
  }

  getMessageContent() {
    return this.messageInput.value.trim();
  }

  clearMessageInput() {
    this.messageInput.value = "";
    this.messageInput.style.height = "auto";
    this.updateSendButtonState();
  }

  showSending() {
    this.sendButton.disabled = true;
    this.sendButton.classList.add("opacity-50");
  }

  hideSending() {
    this.updateSendButtonState();
  }

  disableInput() {
    this.messageInput.disabled = true;
    this.sendButton.disabled = true;
    this.sendButton.classList.add("opacity-50");
  }

  enableInput() {
    this.messageInput.disabled = false;
    this.updateSendButtonState();
  }

  updateSendButtonState() {
    const isEmpty = !this.getMessageContent();
    this.sendButton.disabled = isEmpty;
    this.sendButton.classList.toggle("opacity-50", isEmpty);
  }

  showError(message) {
    alert(message);
  }

  updateUserStatus(username, status) {
    this.users.set(username, status);
    this.renderUsers();
  }

  removeUser(username) {
    this.users.delete(username);
    this.renderUsers();
  }

  renderUsers() {
    if (!this.usersList) return;

    this.usersList.innerHTML = "";
    let onlineCount = 0;

    for (const [username, status] of this.users) {
      if (status === "online") onlineCount++;
      const userElement = document.createElement("div");
      userElement.className = "flex items-center gap-2 py-1.5";

      const statusDot = document.createElement("div");
      statusDot.className = `h-2 w-2 rounded-full ${
        status === "online" ? "bg-green-500" : "bg-red-500"
      }`;

      const nameSpan = document.createElement("span");
      nameSpan.textContent =
        username === this.currentUsername ? `${username} (you)` : username;
      nameSpan.className = "text-sm";

      userElement.appendChild(statusDot);
      userElement.appendChild(nameSpan);
      this.usersList.appendChild(userElement);
    }

    if (this.usersCountLabel) {
      this.usersCountLabel.textContent = `Users (${onlineCount} online)`;
    }
  }
}
