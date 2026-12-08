import type { Metadata } from "next";
import { PageHeader } from "@/components/management/page-header";
import { PageSuspense } from "@/components/management/page-suspense";
import { formatBytes, formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n/admin";
import { listMedia } from "@/lib/queries/media";
import { MediaGrid, type MediaItem } from "./components/media-grid";
import { MediaDropArea, MediaUploadButton } from "./components/media-upload-button";

export const metadata: Metadata = { title: t.media.title };

async function MediaContent() {
  const rows = await listMedia();
  const items: MediaItem[] = rows.map((m) => ({
    id: m.id,
    kind: m.kind,
    url: m.url,
    fileName: m.fileName ?? m.key.split("/").pop() ?? m.key,
    contentType: m.contentType,
    size: formatBytes(m.size),
    bytes: m.size,
    createdAt: formatDateTime(m.createdAt).split(" ")[0],
    uploadedAt: m.createdAt.getTime(),
    products: m.products,
    inSettings: m.settings,
  }));

  return (
    <>
      <PageHeader title={t.media.count(items.length)} description={t.media.listDescription} action={<MediaUploadButton />} />
      <MediaDropArea>
        <MediaGrid items={items} />
      </MediaDropArea>
    </>
  );
}

export default function MediaPage() {
  return (
    <PageSuspense>
      <MediaContent />
    </PageSuspense>
  );
}
