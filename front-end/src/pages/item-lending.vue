<script setup lang="ts">
definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Lend an item',
  description:
    'Post an item lending offer to the community board so neighbors can ask to borrow something you have available.',
})
</script>

<template>
  <BoardSubmissionPage
    kind="item-lending"
    pending-label="Posting lending offer..."
    submit-label="Post lending offer"
    success-text="Lending offer posted."
    title="Lend an item"
  >
    <fieldset class="form-section">
      <legend class="sr-only">The item</legend>

      <div class="field-grid">
        <label class="field field--wide">
          <span class="field__label">Item to lend</span>
          <input
            name="item_available"
            required
            type="text"
          >
        </label>

        <label class="field field--wide">
          <span class="field__label">Condition or notes</span>
          <input
            name="condition"
            required
            type="text"
          >
        </label>

        <label class="field">
          <span class="field__label">Neighborhood</span>
          <input
            list="service-areas"
            name="neighborhood"
            required
            type="text"
          >
        </label>

        <label class="field">
          <span class="field__label">Availability</span>
          <input
            name="availability"
            required
            type="text"
          >
        </label>

        <label class="field field--wide">
          <span class="field__label">Borrowing guidelines</span>
          <textarea
            name="guidelines"
            required
            maxlength="4000"
            rows="3"
          />
        </label>
      </div>
    </fieldset>
  </BoardSubmissionPage>
</template>
