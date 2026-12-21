/**
 * Words shared by every place that offers to swap the sample data for your
 * own: the sample-data banner and the import dialog. One copy, so the two
 * can't drift into promising different things.
 */
export const START_OWN_CONFIRM = {
  title: "Start with your own data?",
  body:
    "This removes the sample data from this browser and gives you an empty Ikid. Your statements are read " +
    "and saved on this device only; nothing is uploaded. You can bring the sample data back only while Ikid is empty.",
  confirmLabel: "Start with my own data",
  cancelLabel: "Keep the sample data",
} as const;

export const RESET_SAMPLE_CONFIRM = {
  title: "Start the sample over?",
  body: "Any changes you made to the sample data will be undone.",
  confirmLabel: "Start over",
} as const;
