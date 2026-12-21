<script setup lang="ts">
definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Borrow an item',
  description:
    'Post an item request to the community board for something you want to borrow, such as a tool, book, or kitchen item.',
})
</script>

<template>
  <BoardSubmissionPage
    kind="item-request"
    pending-label="Posting item request..."
    submit-label="Post item request"
    success-text="Item request posted."
    title="Borrow an item"
  >
    <fieldset class="form-section">
      <legend class="sr-only">The item</legend>

      <div class="field-grid">
        <label class="field field--wide">
          <span class="field__label">Item needed</span>
          <input
            name="item_needed"
            required
            type="text"
          >
        </label>

        <label class="field">
          <span class="field__label">Duration</span>
          <input
            name="duration"
            required
            type="text"
          >
        </label>

        <label class="field">
          <span class="field__label">Need it by <span class="field__optional">(optional)</span></span>
          <input name="needed_by" type="date">
        </label>

        <label class="field">
          <span class="field__label">Your neighborhood</span>
          <input
            list="service-areas"
            name="neighborhood"
            required
            type="text"
          >
        </label>

        <label class="field">
          <span class="field__label">Pickup plan</span>
          <select name="pickup_plan" required>
            <option value="">Select one</option>
            <option>I can pick it up</option>
            <option>I may need drop-off help</option>
            <option>I am flexible</option>
          </select>
        </label>

        <label class="field field--wide">
          <span class="field__label">Details</span>
          <textarea
            name="details"
            required
            maxlength="4000"
            rows="3"
          />
        </label>
      </div>
    </fieldset>
  </BoardSubmissionPage>
</template>
