import { t as tr } from './i18n.ts';
import type { ChatFile } from '../../../packages/contracts/chatFiles.ts';

// Keep attachments separate from the editable text and only pick the two
// allowed fields. Callers may pass an entire composer draft here.
export type ChatAttachments = { images?: string[]; files?: ChatFile[] };

export function attachmentLabel(images = 0, files = 0) {
  return [
    images && tr('chat.imageCount', { count: images }),
    files && tr('chat.fileCount', { count: files }),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function attachmentBody({ images, files }: ChatAttachments) {
  return {
    ...(images?.length && { images }),
    ...(files?.length && { files }),
  };
}

// For a single, explicitly confirmed AI request. Manual staging never
// includes these flags and an absent category must not be sent as [].
export function sharedAttachments(attachments: ChatAttachments) {
  const body = attachmentBody(attachments);
  return {
    ...body,
    ...(body.images && { shareImages: true as const }),
    ...(body.files && { shareFiles: true as const }),
  };
}

export function attachmentIntent(
  attachments: ChatAttachments,
  destination: 'local' | 'chat' | 'plan',
) {
  const label = attachmentLabel(attachments.images?.length, attachments.files?.length);
  if (!label || destination === 'local') return label;
  return destination === 'chat'
    ? tr('chat.summarizeTheKeyPointsOfTheAttachments')
    : tr('chat.reviewTheAttachmentsAndOutlineWhatsRelevantTo');
}
