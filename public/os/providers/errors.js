/* What the error codes of model services mean, in words, and what to do about them. */
const ERRORS = {
  no_key: ['{name} is not connected.', 'key'],
  bad_key: ['{company} did not accept your key. It may have been removed or mistyped.', 'key'],
  permission: ['Your key does not allow this.', 'key'],
  quota: ['Your {company} account is out of credit or has reached its spending limit.', 'billing'],
  rate_limited: ['Too many requests in a short time. Wait a minute, then try again.', 'retry'],
  overloaded: ['{company} is busy right now. Try again in a moment.', 'retry'],
  server: ['{company} had a problem. Try again in a moment.', 'retry'],
  network: ['The connection failed before the answer was complete.', 'retry'],
  offline: ['You are offline. {name} needs a connection.', 'retry'],
  context_too_long: ['The files are too long for this model. Pick fewer files, or shorter excerpts.'],
  max_tokens: ['The answer was longer than the model may write at once. Ask for something smaller.'],
  refusal: ['The model declined this request.'],
  unsupported: ['This device cannot run the on-device model.'],
  not_downloaded: ['The on-device model is not downloaded.'],
  busy: ['The model is still working on another project.', 'retry'],
  local_failed: ['The on-device model stopped.', 'retry'],
  stuck: ['The model kept repeating a step that does not work. Try again, or word the task differently.', 'retry'],
  access: ['Access to this project ended while the task was running. Nothing was changed.'],
  denied: ['The changes were not allowed in this project.'],
};
/** The words for an error code, about the service that gave it: [text, action]. */
export function explain(code, service) {
  const [text, action] = ERRORS[code] ?? [null];
  return text ? [text.replaceAll('{name}', service?.name ?? 'The model').replaceAll('{company}', service?.company ?? 'The service'), action] : null;
}
