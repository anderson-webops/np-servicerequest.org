<script setup lang="ts">
definePageMeta({
  layout: 'home',
})

useSeoMeta({
  title: 'Request a service project',
  description:
    'Post a service project to the community board and describe the job, timing, and location so someone can respond.',
})
</script>

<template>
  <BoardSubmissionPage
    kind="service-request"
    pending-label="Posting service request..."
    submit-label="Post service request"
    success-text="Service request posted."
    title="Request a service project"
  >
    <fieldset class="form-section">
      <legend class="sr-only">The project</legend>

      <div class="field-grid">
        <label class="field">
          <span class="field__label">Project type</span>
          <select name="project_type" required>
            <option value="">Select one</option>
            <option>Cleanup</option>
            <option>Repair</option>
            <option>Accessibility</option>
            <option>Moving help</option>
            <option>Setup or teardown</option>
            <option>Other</option>
          </select>
        </label>

        <label class="field">
          <span class="field__label">Timing</span>
          <input
            name="timing"
            required
            type="text"
          >
        </label>

        <label class="field field--wide">
          <span class="field__label">Location or neighborhood <span class="field__optional">(public)</span></span>
          <input
            autocomplete="address-level2"
            list="service-areas"
            name="location"
            required
            type="text"
          >
        </label>

        <label class="field field--wide">
          <span class="field__label">Project details</span>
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
