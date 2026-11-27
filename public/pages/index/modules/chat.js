export class ChatManager {
  constructor(
    websocketManager,
    uiManager,
    audioManager,
    settingsManager,
    notificationManager,
    userManager,
  ) {
    this.websocketManager = websocketManager;
    this.uiManager = uiManager;
    this.audioManager = audioManager;
    this.settingsManager = settingsManager;
    this.notificationManager = notificationManager;
    this.userManager = userManager;
    this.typingTimeout = null;
    this.isTyping = false;
    this.currentRoom = "general";
    this.rooms = [];
    this.searchDebounce = null;
    this.isSearching = false;

    this.uiManager.setCurrentUser(this.userManager.getCurrentUsername());
    this.uiManager.setCurrentRoom(this.currentRoom);
    this.setupEventListeners();
  }

  setupEventListeners() {
    this.uiManager.messageForm.addEventListener("submit", (e) => {
      e.preventDefault();
      this.handleSubmit(e);
    });

    this.uiManager.messageInput.addEventListener("keydown", (e) => {
      this.handleKeydown(e);
    });

    this.uiManager.messageInput.addEventListener("input", () =>
      this.handleTyping(),
    );

    this.uiManager.reconnectButton.addEventListener("click", () => {
      this.websocketManager.manualReconnect();
    });

    if (this.uiManager.createChannelForm) {
      this.uiManager.createChannelForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const rawName = this.uiManager.newChannelInput.value.trim();
        if (!rawName) return;
        await this.createAndSwitchRoom(rawName);
        this.uiManager.newChannelInput.value = "";
      });
    }

    if (this.uiManager.searchInput) {
      this.uiManager.searchInput.addEventListener("input", () => {
        clearTimeout(this.searchDebounce);
        const query = this.uiManager.searchInput.value.trim();
        if (this.uiManager.clearSearchBtn) {
          this.uiManager.clearSearchBtn.classList.toggle("hidden", !query);
        }
        this.searchDebounce = setTimeout(() => {
          if (query) {
            this.performSearch(query);
          } else if (this.isSearching) {
            this.isSearching = false;
            this.uiManager.setSearchBanner("", 0);
            this.loadMessagesForRoom(this.currentRoom);
          }
        }, 250);
      });
    }

    if (this.uiManager.clearSearchBtn) {
      this.uiManager.clearSearchBtn.addEventListener("click", () => {
        this.uiManager.searchInput.value = "";
        this.uiManager.clearSearchBtn.classList.add("hidden");
        this.isSearching = false;
        this.uiManager.setSearchBanner("", 0);
        this.loadMessagesForRoom(this.currentRoom);
      });
    }

    document.querySelectorAll("[data-bot-cmd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = btn.getAttribute("data-bot-cmd");
        if (!cmd || !this.websocketManager.isConnectedStatus()) return;
        this.websocketManager.send({
          type: "message",
          room: this.currentRoom,
          content: cmd,
        });
      });
    });
  }

  handleSubmit() {
    if (!this.websocketManager.isConnectedStatus()) return;

    const content = this.uiManager.getMessageContent();
    if (content) {
      this.uiManager.showSending();

      const success = this.websocketManager.send({
        type: "message",
        room: this.currentRoom,
        content,
      });

      if (success) {
        this.uiManager.clearMessageInput();
      }

      this.uiManager.hideSending();
    }
  }

  handleKeydown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!this.websocketManager.isConnectedStatus()) return;
      const content = this.uiManager.getMessageContent();
      if (content) {
        this.handleSubmit();
      }
    }
  }

  handleTyping() {
    if (!this.isTyping) {
      this.isTyping = true;
      this.sendTypingStatus(true);
    }

    if (this.typingTimeout) {
      clearTimeout(this.typingTimeout);
    }

    this.typingTimeout = setTimeout(() => {
      this.isTyping = false;
      this.sendTypingStatus(false);
    }, 1000);
  }

  sendTypingStatus(isTyping) {
    this.websocketManager.send({
      type: "typing",
      room: this.currentRoom,
      isTyping,
    });
  }

  async loadRooms() {
    try {
      const response = await fetch("/rooms");
      if (!response.ok) return;
      this.rooms = await response.json();
      this.uiManager.renderChannels(this.rooms, this.currentRoom, (roomName) => {
        this.switchRoom(roomName);
      });
    } catch (error) {
      console.error("Error loading rooms:", error);
    }
  }

  async createAndSwitchRoom(name) {
    try {
      const response = await fetch("/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        this.uiManager.showError(err.error || "Failed to create channel");
        return;
      }
      const created = await response.json();
      await this.loadRooms();
      await this.switchRoom(created.name);
    } catch (error) {
      console.error("Error creating room:", error);
    }
  }

  async switchRoom(roomName) {
    if (roomName === this.currentRoom && !this.isSearching) return;
    this.currentRoom = roomName;
    this.isSearching = false;
    if (this.uiManager.searchInput) this.uiManager.searchInput.value = "";
    if (this.uiManager.clearSearchBtn) {
      this.uiManager.clearSearchBtn.classList.add("hidden");
    }
    this.uiManager.setSearchBanner("", 0);
    this.uiManager.setCurrentRoom(roomName);
    this.uiManager.updateTypingIndicator("");
    this.uiManager.renderChannels(this.rooms, this.currentRoom, (r) => {
      this.switchRoom(r);
    });
    await this.loadMessagesForRoom(roomName);
  }

  async loadMessagesForRoom(roomName) {
    this.uiManager.showLoadingState();
    try {
      const response = await fetch(
        `/messages?room=${encodeURIComponent(roomName)}`,
      );
      if (!response.ok) {
        throw new Error("Failed to load messages");
      }
      const messages = await response.json();
      messages.reverse();
      this.uiManager.clearMessages();
      messages.forEach((msg) => this.uiManager.appendMessage(msg));
      this.uiManager.updateEmptyState();
    } catch (error) {
      console.error("Error loading messages:", error);
    } finally {
      this.uiManager.hideLoadingState();
      requestAnimationFrame(() => {
        this.uiManager.scrollToBottom(false);
      });
    }
  }

  async performSearch(query) {
    this.isSearching = true;
    try {
      const response = await fetch(
        `/search?room=${encodeURIComponent(this.currentRoom)}&query=${encodeURIComponent(query)}`,
      );
      if (!response.ok) throw new Error("Search failed");
      const results = await response.json();
      results.reverse();
      this.uiManager.clearMessages();
      results.forEach((msg) => this.uiManager.appendMessage(msg));
      this.uiManager.setSearchBanner(query, results.length);
    } catch (error) {
      console.error("Search error:", error);
    }
  }

  async handleInitialLoad() {
    await this.loadRooms();
    await this.loadMessagesForRoom(this.currentRoom);
  }

  handleWebSocketMessage(event) {
    const data = JSON.parse(event.data);

    switch (data.type) {
      case "message": {
        const msgRoom = data.room || "general";
        if (msgRoom === this.currentRoom && !this.isSearching) {
          this.uiManager.appendMessage(data);
        }
        this.audioManager.playMessageNotification();
        if (!this.userManager.isCurrentUser(data.username)) {
          this.notificationManager.notify(
            `New Message in #${msgRoom}`,
            {
              body: `${data.username}: ${data.content}`,
              tag: "chat-message",
            },
          );
        }
        break;
      }

      case "typing": {
        const typingRoom = data.room || "general";
        if (typingRoom === this.currentRoom) {
          this.uiManager.updateTypingIndicator(data.message);
        }
        break;
      }

      case "room_created":
        this.loadRooms();
        break;
    }
  }
}
