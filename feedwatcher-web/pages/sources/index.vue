<template>
  <SourceItemsLayout
    title="Sources"
    display-count="unreadCount"
    show-add-source
    @onSourceSelected="onSourceSelected"
    @onLabelSelected="onLabelSelected"
    @onRootSelected="onRootSelected"
  >
    <SourceItemsActionsRow
      v-model:filter-status="filterStatus"
      filter-placeholder="Filter items…"
    />
    <SourceItemsList
      :items="sourceItemsStore.sourceItems"
      :loading="sourceItemsStore.loading"
    />
  </SourceItemsLayout>
</template>

<script setup>
import SourceItemsList from "~~/components/SourceItemsList.vue";
const sourceItemsStore = SourceItemsStore();
const filterStatus = ref("unread");
const { onSourceSelected, onLabelSelected, onRootSelected } =
  useSourceItemsPage({
    filterStatus,
    filterSaved: false,
    syncSourcesStore: true,
    syncRoute: true,
    routeQueryInit: true,
  });
useSourceItemsInfiniteScroll();
useItemKeyboardNav({
  getItems: () => sourceItemsStore.sourceItems,
});
</script>
