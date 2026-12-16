<script>
  let count = $state(0);
</script>

<div>
  <button type="button" onclick={() => count++}>Increment count</button>
  <output aria-label="Count">{count}</output>
</div>
