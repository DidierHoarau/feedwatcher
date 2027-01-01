<template>
  <table class="shortcut-table">
    <tbody>
      <tr v-for="shortcut in shortcuts" :key="shortcut.keys">
        <td><kbd>{{ shortcut.keys }}</kbd></td>
        <td>{{ shortcut.action }}</td>
      </tr>
    </tbody>
  </table>
</template>

<script setup>
import { KEYBOARD_SHORTCUTS } from "~~/services/KeyboardShortcuts";

const shortcuts = KEYBOARD_SHORTCUTS;
</script>

<style scoped>
.shortcut-table td {
  padding: var(--space-2xs, 0.25rem) var(--space-sm, 0.5rem);
}

.shortcut-table td:first-child {
  white-space: nowrap;
}

.shortcut-table kbd {
  margin: 0;
}
</style>
