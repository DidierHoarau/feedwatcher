<template>
  <Teleport to="body">
    <div
      v-if="visible"
      :class="['app-modal-backdrop', backdropClass]"
      v-on:click="$emit('close')"
    >
      <div
        :class="['app-modal-panel', panelClass, panelSizeClass]"
        role="dialog"
        aria-modal="true"
        :aria-label="ariaLabel"
        v-on:click.stop
      >
        <slot />
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed } from "vue";

const props = defineProps({
  visible: { type: Boolean, default: false },
  backdropClass: { type: String, default: "" },
  panelClass: { type: String, default: "" },
  panelSize: { type: String, default: "medium" },
  ariaLabel: { type: String, default: "" },
});

defineEmits(["close"]);

const panelSizeClass = computed(() =>
  props.panelSize === "narrow" ? "app-modal-panel-narrow" : "app-modal-panel-wide",
);
</script>

<style scoped>
.app-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--z-index-modal);
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--color-shadow-lg, rgba(0, 0, 0, 0.5)) 60%, transparent);
  padding: var(--space-md, 1em);
}

.app-modal-panel {
  background: var(--color-bg);
  color: var(--color-text);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg, 8px);
  box-shadow: 0 8px 24px var(--color-shadow-lg, rgba(0, 0, 0, 0.5));
  padding: var(--space-lg, 1.5em);
  max-height: calc(100dvh - 2rem);
  overflow: auto;
}

.app-modal-panel-wide {
  width: min(28rem, calc(100vw - 2rem));
}

.app-modal-panel-narrow {
  max-width: min(24rem, calc(100vw - 2rem));
}

.app-modal-panel :deep(h2) {
  font-size: var(--font-lg, 1.2em);
  margin-top: 0;
}
</style>
