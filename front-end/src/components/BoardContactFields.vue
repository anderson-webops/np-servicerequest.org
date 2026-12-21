<script setup lang="ts">
import {
  boardContactMethodOptions,
  getBoardContactValueAutocomplete,
  getBoardContactValueInputMode,
  getBoardContactValueLabel,
  getBoardContactValueType,
  normalizeBoardContactMethod,
} from '~/utils/contact'

defineProps<{ replyEmailsAvailable: boolean }>()

const contactMethod = ref(normalizeBoardContactMethod('email'))
const notify = ref(false)
</script>

<template>
  <fieldset class="form-section">
    <legend>Contact details</legend>
    <p class="form-section__note">
      Posts are public. Anyone can reveal your contact details.
    </p>

    <div class="field-grid">
      <label class="field field--wide">
        <span class="field__label">Your name</span>
        <input
          autocomplete="name"
          name="name"
          required
          type="text"
        >
      </label>

      <label class="field">
        <span class="field__label">Contact method</span>
        <select v-model="contactMethod" name="contact_method" required>
          <option
            v-for="option in boardContactMethodOptions"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
      </label>

      <label class="field">
        <span class="field__label">{{ getBoardContactValueLabel(contactMethod) }}</span>
        <input
          :autocomplete="getBoardContactValueAutocomplete(contactMethod)"
          :inputmode="getBoardContactValueInputMode(contactMethod)"
          :type="getBoardContactValueType(contactMethod)"
          name="contact_value"
          required
        >
      </label>

      <label class="field field--wide">
        <span class="field__label">Contact note <span class="field__optional">(optional)</span></span>
        <input
          name="contact_note"
          type="text"
        >
      </label>

      <label v-show="replyEmailsAvailable" class="notification-option field--wide">
        <input
          v-model="notify"
          :disabled="!replyEmailsAvailable"
          type="checkbox"
          name="notification_preference"
          value="email"
        >
        Email me when someone replies
      </label>

      <label v-if="notify" v-show="replyEmailsAvailable" class="field field--wide">
        <span class="field__label">
          Notification email
          <span v-if="contactMethod === 'email'" class="field__optional">(optional)</span>
        </span>
        <input
          autocomplete="email"
          name="notification_email"
          :disabled="!replyEmailsAvailable"
          :placeholder="contactMethod === 'email' ? 'Defaults to your contact email' : ''"
          :required="contactMethod === 'phone'"
          type="email"
        >
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.notification-option {
  display: flex;
  align-items: center;
  min-height: 2.5rem;
  gap: 0.625rem;
  color: var(--site-heading);
  font-size: var(--text-sm);
  cursor: pointer;
}

.notification-option input {
  flex: none;
  width: 1.125rem;
  height: 1.125rem;
  accent-color: var(--site-button-bg);
}
</style>
