<script setup>
import { ref } from "vue";

const count = ref(0);
</script>

<template>
  <div>
    <button type="button" @click="count++">Increment count</button>
    <output aria-label="Count">{{ count }}</output>
  </div>
</template>
