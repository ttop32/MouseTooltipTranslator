<template>
  <v-toolbar color="surface" density="compact" border="b">
    <v-btn v-if="!hideBack" icon @click="$router.go(-1)">
      <v-icon>mdi-chevron-left</v-icon>
    </v-btn>
    <v-toolbar-title :class="{ 'ml-4': hideBack }">{{ title }}</v-toolbar-title>
    <v-spacer></v-spacer>

    <slot />
  </v-toolbar>
</template>
<script>
export default {
  name: "BackHeader",
  props: {
    title: String,
    hideBack: { type: Boolean, default: false },
  },
};
</script>
<style>
.scroll-container {
  height: calc(100vh - 64px);
}
</style>
