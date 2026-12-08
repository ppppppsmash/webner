/**
 * "Delete the unused files" of the media library leaves files younger than this alone: a file that was just
 * uploaded may belong to a product form that has not been saved yet. Shared by the page (client) and the action.
 */
export const MEDIA_CLEANUP_MIN_AGE_MS = 24 * 60 * 60 * 1000;
