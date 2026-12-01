<template>
  <article class="sourceitem-layout">
    <div class="sourceitem-layout-thumbnail">
      <div
        v-if="item.thumbnail"
        class="sourceitem-thumbnail"
        :style="{ backgroundImage: `url(${item.thumbnail})` }"
      ></div>
    </div>

    <div
      class="sourceitem-layout-title"
      v-on:click="clickedItem()"
      :class="{ 'sourceitem-read': item.status == 'read' }"
    >
      <span class="sourceitem-date">{{
        relativeTime(item.datePublished)
      }}</span>
      {{ item.title }}
      <span
        v-if="podcastProgressPercent > 0"
        class="sourceitem-podcast-progress"
      >
        <span
          class="sourceitem-podcast-progress-fill"
          :style="{ width: podcastProgressPercent + '%' }"
        ></span>
      </span>
    </div>

    <div class="sourceitem-layout-meta">
      <div class="sourceitem-meta-text">
        <span class="sourceitem-source-name">{{ item.sourceName }}</span>
        <div
          v-if="item.tags && item.tags.length > 0"
          class="sourceitem-tags"
        >
          <span v-for="tag in item.tags" :key="tag" class="sourceitem-tag">{{
            tag
          }}</span>
        </div>
      </div>

      <div class="sourceitem-actions-row">
        <button
          v-if="isPodcastItem"
          type="button"
          class="sourceitem-overlay-btn podcast-play-icon"
          :title="playButtonTitle"
          :aria-label="playButtonTitle"
          @click.stop="playPodcast()"
        >
          <i
            :class="
              isCurrentlyPlaying
                ? 'bi bi-pause-circle-fill'
                : 'bi bi-play-circle-fill'
            "
            class="source-action"
          ></i>
        </button>
        <button
          v-if="isPodcastItem"
          type="button"
          class="sourceitem-overlay-btn"
          :title="
            item.status == 'read' ? 'Mark as not played' : 'Mark as played (skip)'
          "
          :aria-label="
            item.status == 'read' ? 'Mark as not played' : 'Mark as played (skip)'
          "
          @click.stop="markReadStatus(item.status == 'read' ? 'unread' : 'read')"
        >
          <i
            :class="item.status == 'read' ? 'bi bi-check2-circle' : 'bi bi-circle'"
            class="source-action"
          ></i>
        </button>
        <button
          v-else
          type="button"
          class="sourceitem-overlay-btn"
          :title="item.status == 'read' ? 'Mark as unread' : 'Mark as read'"
          :aria-label="item.status == 'read' ? 'Mark as unread' : 'Mark as read'"
          @click.stop="markReadStatus(item.status == 'read' ? 'unread' : 'read')"
        >
          <i
            :class="item.status == 'read' ? 'bi bi-envelope-open' : 'bi bi-envelope'"
            class="source-action"
          ></i>
        </button>
        <button
          type="button"
          class="sourceitem-overlay-btn"
          :title="isSaved ? 'Remove bookmark' : 'Save bookmark'"
          :aria-label="isSaved ? 'Remove bookmark' : 'Save bookmark'"
          @click.stop="isSaved ? unSaveItem() : saveItem()"
        >
          <i
            :class="isSaved ? 'bi bi-bookmark-check-fill' : 'bi bi-bookmark-plus'"
            class="source-action"
          ></i>
        </button>
        <button
          type="button"
          class="sourceitem-overlay-btn"
          title="Edit tags"
          aria-label="Edit tags"
          @click.stop="editTags()"
        >
          <i class="bi bi-tags source-action"></i>
        </button>
        <button
          type="button"
          class="sourceitem-overlay-btn"
          title="Open link"
          aria-label="Open link"
          @click.stop="openItemLink()"
        >
          <i class="bi bi-box-arrow-up-right source-action"></i>
        </button>
      </div>
    </div>

    <div
      :class="{
        'sourceitem-active': isActive,
        'sourceitem-notactive': !isActive,
      }"
      class="sourceitem-layout-content"
    >
      <Transition>
        <iframe
          v-if="isActive"
          class="sourceitem-content-frame"
          :srcdoc="iframeContent"
          sandbox="allow-popups allow-scripts"
          scrolling="no"
          ref="contentFrame"
        ></iframe>
      </Transition>
    </div>
  </article>
</template>

<script>
import axios from "axios";
import { handleError, EventBus, EventTypes } from "~~/services/EventBus";
import Config from "~~/services/Config.ts";
import { AuthService } from "~~/services/AuthService";
import { PreferencesService } from "~~/services/PreferencesService";
import { isSafeHttpUrl } from "~~/services/SafeUrl";

// Built via concatenation: SFC tooling ends the <script> block at the first
// literal closing tag, even inside a string.
const IFRAME_CLOSING_TAGS = "</" + "script></body></html>";

export default {
  props: {
    item: {},
  },
  data() {
    return {
      isActive: false,
      frameHeight: 200,
      autoMarkReadObserver: null,
      wasIntersected: false,
    };
  },
  computed: {
    isSaved() {
      return this.item?.isSaved === true;
    },
    isPodcastItem() {
      return !!(this.item?.info?.isPodcast && this.item?.info?.audioUrl);
    },
    isCurrentlyPlaying() {
      const store = PodcastPlayerStore();
      return store.currentItem?.id === this.item?.id && store.isPlaying;
    },
    podcastProgressPercent() {
      if (!this.isPodcastItem || this.item.status === "read") return 0;
      const position = Number(this.item.playbackPositionSeconds) || 0;
      const duration = Number(this.item.playbackDurationSeconds) || 0;
      if (position <= 0 || duration <= 0) return 0;
      return Math.min(100, (position / duration) * 100);
    },
    hasSavedPodcastPosition() {
      return (
        this.isPodcastItem &&
        (Number(this.item.playbackPositionSeconds) || 0) > 3 &&
        this.podcastProgressPercent < 100
      );
    },
    playButtonTitle() {
      if (this.isCurrentlyPlaying) return "Pause episode";
      if (this.hasSavedPodcastPosition) {
        return `Resume from ${this.formatTime(this.item.playbackPositionSeconds)}`;
      }
      return "Play episode";
    },
    iframeContent() {
      const isDark = (localStorage.getItem("UI_THEME") || "dark") === "dark";
      const bg = isDark ? "#11191f" : "#ffffff";
      const fg = isDark ? "#c2cfd6" : "#1a1a1a";
      const linkColor = isDark ? "#6ea8fe" : "#1a56db";
      // The frame is sandboxed without allow-same-origin, so the parent can
      // no longer read contentDocument: the frame reports its height instead.
      return `<!DOCTYPE html><html><head><style>
        body { margin: 0; padding: 0.5em; font-family: sans-serif; font-size: 14px; word-break: break-word; overflow-wrap: break-word; background-color: ${bg}; color: ${fg}; }
        img { max-width: 100%; height: auto; }
        a { color: ${linkColor}; }
      </style></head><body>${this.item.content || ""}<script>
        (function () {
          function report() {
            window.parent.postMessage(
              { type: "FW_IFRAME_HEIGHT", height: document.body.scrollHeight },
              "*"
            );
          }
          window.addEventListener("load", report);
          try {
            new ResizeObserver(report).observe(document.body);
          } catch (err) {
            setInterval(report, 1000);
          }
        })();
      ${IFRAME_CLOSING_TAGS}`;
    },
  },
  mounted() {
    let lastKnownTop = null;
    this.autoMarkReadObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          this.wasIntersected = true;
          lastKnownTop = entry.boundingClientRect.top;
        } else if (this.wasIntersected && this.item.status === "unread") {
          const currentTop = entry.boundingClientRect.top;
          // Mark as read when the user scrolled down past the item
          // (element's top decreased / moved upward, or left the viewport entirely)
          if (
            currentTop < 0 ||
            (lastKnownTop !== null && currentTop < lastKnownTop)
          ) {
            if (PreferencesService.isAutoMarkReadEnabled()) {
              this.markReadStatus("read");
            }
            this.autoMarkReadObserver.disconnect();
          }
        }
      }
    });
    this.autoMarkReadObserver.observe(this.$el);
    window.addEventListener("message", this.onFrameMessage);
  },
  beforeUnmount() {
    if (this.autoMarkReadObserver) {
      this.autoMarkReadObserver.disconnect();
    }
    window.removeEventListener("message", this.onFrameMessage);
  },
  methods: {
    async playPodcast() {
      const store = PodcastPlayerStore();
      if (this.isCurrentlyPlaying) {
        store.pause();
      } else {
        store.play(this.item);
        useRouter().push({ path: "/podcast", query: { itemId: this.item.id } });
      }
    },
    async clickedItem() {
      const mode = PreferencesService.getOpenDetailsMode();
      switch (mode) {
        case "expand":
          this.isActive = !this.isActive;
          if (this.isActive) {
            this.markReadStatus("read");
          }
          break;
        case "dialog-summary":
          this.openItemDialog(false);
          break;
        case "dialog-full":
          this.openItemDialog(true);
          break;
        case "external":
          this.openItemExternal();
          break;
      }
    },
    async saveItem() {
      axios
        .put(
          `${(await Config.get()).SERVER_URL}/lists/items`,
          { itemId: this.item.id },
          await AuthService.getAuthHeader(),
        )
        .then((res) => {
          this.item.isSaved = true;
          EventBus.emit(EventTypes.ITEMS_UPDATED, {});
        })
        .catch(handleError);
    },
    async unSaveItem() {
      axios
        .delete(
          `${(await Config.get()).SERVER_URL}/lists/items/${this.item.id}`,
          await AuthService.getAuthHeader(),
        )
        .then((res) => {
          this.item.isSaved = false;
          EventBus.emit(EventTypes.ITEMS_UPDATED, {});
        })
        .catch(handleError);
    },
    async openItemLink() {
      await this.markReadStatus("read");
      // Podcast items with no webpage URL: open the player page instead
      if (this.isPodcastItem && !this.item.url) {
        const store = PodcastPlayerStore();
        store.play(this.item);
        useRouter().push({ path: "/podcast", query: { itemId: this.item.id } });
        return;
      }
      const mode = PreferencesService.getOpenLinksMode();
      switch (mode) {
        case "dialog-summary":
          this.openItemDialog(false);
          break;
        case "dialog-full":
          this.openItemDialog(true);
          break;
        case "external":
          this.openItemExternal();
          break;
      }
    },
    openItemDialog(showFullSource) {
      EventBus.emit(EventTypes.OPEN_ITEM, { item: this.item, showFullSource });
    },
    editTags() {
      EventBus.emit(EventTypes.OPEN_ITEM_TAGS, { item: this.item });
    },
    openItemExternal() {
      if (isSafeHttpUrl(this.item?.url)) {
        window.open(this.item.url, "_blank", "noopener,noreferrer");
      }
    },
    async markReadStatus(status) {
      axios
        .put(
          `${(await Config.get()).SERVER_URL}/items/status`,
          { status, itemIds: [this.item.id] },
          await AuthService.getAuthHeader(),
        )
        .then((res) => {
          this.item.status = status;
          EventBus.emit(EventTypes.ITEMS_UPDATED, {});
        })
        .catch(handleError);
    },
    onFrameMessage(event) {
      if (event?.data?.type !== "FW_IFRAME_HEIGHT") {
        return;
      }
      const frame = this.$refs.contentFrame;
      if (!frame || event.source !== frame.contentWindow) {
        return;
      }
      const height = Number(event.data.height);
      if (isFinite(height) && height > 0) {
        frame.style.height = height + "px";
      }
    },
    formatTime(seconds) {
      if (!seconds || isNaN(seconds)) return "0:00";
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = Math.floor(seconds % 60);
      if (h > 0) {
        return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
      }
      return `${m}:${String(s).padStart(2, "0")}`;
    },
    relativeTime(date) {
      const delta = Math.round((new Date() - new Date(date)) / 1000);
      const minute = 60,
        hour = minute * 60,
        day = hour * 24,
        week = day * 7,
        month = day * 30,
        year = day * 365;
      if (delta < 60) {
        return "just now";
      } else if (delta < hour) {
        return Math.floor(delta / minute) + " minutes ago";
      } else if (delta < 2 * hour) {
        return "1 hour ago";
      } else if (delta < day) {
        return Math.floor(delta / hour) + " hours ago";
      } else if (delta < 2 * day) {
        return "1 day ago";
      } else if (delta < week) {
        return Math.floor(delta / day) + " days ago";
      } else if (delta < 2 * week) {
        return "1 week ago";
      } else if (delta < month) {
        return Math.floor(delta / week) + " weeks ago";
      } else if (delta < 2 * month) {
        return "1 month ago";
      } else if (delta < year) {
        return Math.floor(delta / month) + " months ago";
      } else if (delta < 2 * year) {
        return "1 year ago";
      } else {
        return Math.floor(delta / year) + " years ago";
      }
    },
  },
};
</script>

<style scoped>
.sourceitem-active {
  height: auto;
  border-top: 2px solid var(--color-border);
  padding-top: var(--space-md);
}
.sourceitem-notactive {
  height: 0px;
}
.sourceitem-layout {
  display: grid;
  grid-template-rows: auto auto 1fr;
  /* minmax(0, 1fr): the meta row holds unshrinkable action buttons next to
     an ellipsized source name — the track must be allowed below the content
     min-width or it overflows the card on narrow screens */
  grid-template-columns: auto minmax(0, 1fr);
  width: 100%;
  height: auto;
  grid-gap: var(--space-sm);
  position: relative;
}
.sourceitem-layout-title {
  grid-row: 1;
  grid-column: 2;
  word-break: break-word;
  overflow-wrap: break-word;
}
.sourceitem-layout-thumbnail {
  grid-row: 1 / 3;
  grid-column: 1;
}
.sourceitem-thumbnail {
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  height: 100%;
  width: min(7em, 20vw);
}
.sourceitem-layout-content {
  grid-row: 3;
  grid-column: 1 / 3;
  overflow: hidden;
}
.sourceitem-content-frame {
  width: 100%;
  border: none;
  display: block;
}
.sourceitem-layout-meta {
  grid-row: 2;
  grid-column: 2 / 3;
  display: flex;
  align-items: flex-start;
  gap: var(--space-sm);
  text-align: left;
}
.sourceitem-meta-text {
  min-width: 0;
  flex: 1 1 auto;
  font-size: var(--font-xs);
  opacity: 0.5;
}
.sourceitem-source-name {
  display: block;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.sourceitem-actions-row {
  display: flex;
  gap: var(--space-xs);
  margin-left: auto;
  flex-shrink: 0;
}
.sourceitem-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-top: 2px;
}
.sourceitem-tag {
  display: inline-block;
  background: var(--color-bg-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
  padding: 0 0.5em;
  font-size: 0.9em;
}
.sourceitem-date {
  font-size: var(--font-xs);
  padding-right: var(--space-md);
}
.sourceitem-podcast-progress {
  display: block;
  height: 3px;
  margin-top: 4px;
  background-color: var(--color-border);
  border-radius: 2px;
  overflow: hidden;
}
.sourceitem-podcast-progress-fill {
  display: block;
  height: 100%;
  background-color: var(--color-primary);
}
.sourceitem-read,
.sourceitem-date {
  opacity: 0.5;
}
.source-action {
  font-size: 1.4em;
}

.sourceitem-overlay-btn {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: var(--color-text);
  padding: 0;
  margin: 0;
  cursor: pointer;
  border-radius: var(--radius-full);
}
.sourceitem-overlay-btn .source-action {
  font-size: 1em;
}
.sourceitem-overlay-btn.podcast-play-icon {
  color: var(--color-primary);
}
.sourceitem-overlay-btn:active {
  background: var(--color-bg-hover);
}
/* Pico draws its ring on :focus (not :focus-visible), which leaves it stuck after a tap/click */
.sourceitem-overlay-btn:focus {
  --pico-box-shadow: none;
}
.sourceitem-overlay-btn:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 1px;
}

@media (max-width: 700px) {
  .sourceitem-layout {
    grid-template-columns: 4em minmax(0, 1fr);
    grid-gap: var(--space-xs) var(--space-sm);
    padding: var(--space-sm) 0;
  }
  .sourceitem-layout-thumbnail {
    grid-row: 1;
    align-self: start;
  }
  .sourceitem-thumbnail {
    width: 4em;
    height: 4em;
    border-radius: var(--radius-md);
  }
}

.v-enter-active,
.v-leave-active {
  transition: opacity 1s ease;
}

.v-enter-from,
.v-leave-to {
  opacity: 0;
}
</style>
