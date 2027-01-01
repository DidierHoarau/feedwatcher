<template>
  <div class="settings-tab-content">
    <article class="settings-card">
      <header>
        <h4><i class="bi bi-info-circle"></i> Keyboard shortcuts</h4>
      </header>
      <KeyboardShortcutsTable class="shortcuts-info-table" />
      <p class="shortcuts-info-hint">
        Press <kbd>?</kbd> anywhere to open the shortcuts help.
      </p>
    </article>
  </div>
</template>

<script setup>
import KeyboardShortcutsTable from "~~/components/KeyboardShortcutsTable.vue";
</script>

<style scoped>
.shortcuts-info-hint {
  color: var(--color-text-muted);
}
</style>
