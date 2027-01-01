<template>
  <AppModal
    :visible="visible"
    backdrop-class="shortcuts-help-backdrop"
    panel-class="shortcuts-help-panel"
    panel-size="narrow"
    aria-label="Keyboard shortcuts"
    @close="close()"
  >
    <h2>Keyboard shortcuts</h2>
    <KeyboardShortcutsTable class="shortcuts-help-table" />
    <button class="secondary" v-on:click="close()">Close</button>
  </AppModal>
</template>

<script>
import AppModal from "~~/components/AppModal.vue";
import KeyboardShortcutsTable from "~~/components/KeyboardShortcutsTable.vue";
import { EventBus, EventTypes } from "~~/services/EventBus";

export default {
  components: { AppModal, KeyboardShortcutsTable },
  data() {
    return {
      visible: false,
    };
  },
  mounted() {
    document.addEventListener("keydown", this.onKeydown);
    this.onShow = () => {
      this.visible = true;
    };
    EventBus.on(EventTypes.SHORTCUTS_HELP, this.onShow);
  },
  beforeUnmount() {
    document.removeEventListener("keydown", this.onKeydown);
    EventBus.off(EventTypes.SHORTCUTS_HELP, this.onShow);
  },
  methods: {
    onKeydown(event) {
      if (this.visible && event.key === "Escape") {
        event.stopPropagation();
        this.close();
      }
    },
    close() {
      this.visible = false;
    },
  },
};
</script>

<style scoped>
button {
  width: auto;
}
</style>
