import Image from "next/image";

/** A kitchen's banner as a small square thumbnail, or its initials when it has no banner. */
export default function KitchenAvatar({ name, bannerUrl, size = 40 }: { name: string; bannerUrl: string | null; size?: number }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-accent-50 text-xs font-semibold text-accent-800"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {bannerUrl ? <Image src={bannerUrl} alt="" fill sizes={`${size}px`} className="object-cover" /> : initials}
    </span>
  );
}
