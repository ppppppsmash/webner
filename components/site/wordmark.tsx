import Image from "next/image";
import { imageSrc } from "@/lib/media-src";
import { cn } from "@/lib/utils";

/**
 * Logo of the public site (header and footer). With a logo picture (management panel → 設定 → 標誌圖片) that picture
 * is shown as it is; otherwise the site name (設定 → 網站名稱) in bold sans like the packaging, with a small "Germany" line.
 */
export function Wordmark({
  name,
  color,
  logoUrl = "",
  className,
  onTint = false,
  priority = false,
}: {
  name: string;
  /** #rrggbb from the settings; only for the text logo */
  color: string;
  /** Uploaded logo picture; empty for the text logo */
  logoUrl?: string;
  className?: string;
  onTint?: boolean;
  /** Above the fold (header): load at once */
  priority?: boolean;
}) {
  if (logoUrl) {
    return (
      // The attributes only reserve room: the height is fixed and the width follows the picture's own proportions.
      <Image
        src={imageSrc(logoUrl)}
        alt={name}
        width={320}
        height={128}
        priority={priority}
        data-testid="site-logo"
        className={cn("block h-13 w-auto max-w-[min(18rem,58vw)] object-contain object-left", className)}
      />
    );
  }
  return (
    <span className={cn("inline-flex flex-col leading-none", className)}>
      <span className="text-[1.9rem] font-extrabold tracking-[-0.03em] whitespace-nowrap" style={{ fontFamily: "var(--font-body)", color }}>
        {name}
      </span>
      <span className={cn("mt-0.5 text-[0.58rem] font-semibold tracking-[0.32em] uppercase", onTint ? "text-ink" : "text-ink-2")}>Germany</span>
    </span>
  );
}
