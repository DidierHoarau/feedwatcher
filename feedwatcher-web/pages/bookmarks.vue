<template>
  <SourceItemsLayout
    title="Bookmarks"
    display-count="savedCount"
    lazy-tree
    @onSourceSelected="onSourceSelected"
    @onLabelSelected="onLabelSelected"
    @onRootSelected="onRootSelected"
  >
    <SourceItemsActionsRow
      v-model:filter-status="filterStatus"
      filter-placeholder="Filter bookmarks…"
    />
    <div id="sources-items-list">
      <SourceItemsList
        :items="sourceItemsStore.sourceItems"
        :loading="sourceItemsStore.loading"
      />
    </div>
  </SourceItemsLayout>
</template>

<script setup>
import SourceItemsList from "~~/components/SourceItemsList.vue";
const sourceItemsStore = SourceItemsStore();
const filterStatus = ref("all");
const { onSourceSelected, onLabelSelected, onRootSelected } =
  useSourceItemsPage({
    filterStatus,
    filterSaved: true,
    syncSourcesStore: true,
  });
useSourceItemsInfiniteScroll();
useItemKeyboardNav({
  getItems: () => sourceItemsStore.sourceItems,
});
</script>

<style scoped>
@media (max-width: 700px) {
  #sources-items-list {
    overflow: scroll;
    grid-row: 4;
    grid-column-start: 1;
    grid-column-end: span 2;
  }
}

@media (min-width: 701px) {
  #sources-items-list {
    overflow: auto;
    grid-row: 3;
    grid-column-start: 2;
    grid-column-end: span 2;
  }
}
</style>
