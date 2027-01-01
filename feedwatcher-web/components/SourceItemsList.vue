<template>
  <div id="sources-items-list-page">
    <div
      class="item-list-card"
      v-for="sourceItem in items"
      v-bind:key="sourceItem.id"
      v-bind:data-kb-card="sourceItem.id"
    >
      <LazySourceItem
        class="fade-in-fast item-list-card"
        :item="sourceItem"
      />
    </div>
    <div id="sources-items-list-page-next">
      <Loading v-if="loading" />
      <span v-if="items.length == 0 && !loading">No items</span>
    </div>
  </div>
</template>

<script setup>
defineProps({
  items: { type: Array, default: () => [] },
  loading: { type: Boolean, default: false },
});
</script>

<style scoped>
#sources-items-list-page {
  grid-row: 4;
  grid-column: 1 / 3;
  display: flex;
  align-items: flex-start;
  align-content: flex-start;
  flex-wrap: wrap;
  gap: var(--space-md);
}

@media (min-width: 701px) {
  #sources-items-list-page {
    grid-row: 3;
    grid-column-start: 2;
    grid-column-end: span 2;
    overflow: auto;
  }
}

#sources-items-list-page-next {
  width: 100%;
}
</style>
