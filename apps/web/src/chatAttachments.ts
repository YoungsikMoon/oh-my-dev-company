import type { ChatFile } from '../../../packages/contracts/chatFiles.ts';

// Keep attachments separate from the editable text and only pick the two
// allowed fields. Callers may pass an entire composer draft here.
export type ChatAttachments = { images?: string[]; files?: ChatFile[] };

export function attachmentLabel(images = 0, files = 0) {
  return [images && '이미지 ' + images + '장', files && '파일 ' + files + '개']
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
    ? '첨부 자료의 핵심 내용을 요약해 주세요.'
    : '첨부 자료를 검토하고 업무에 필요한 내용을 정리해 주세요.';
}
