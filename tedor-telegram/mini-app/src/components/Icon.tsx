/** The few line icons the tabs and cards use. Always beside a word. */

const PATHS = {
  home: "M3 11l9-7 9 7M6 9.5V20h12V9.5",
  tutors: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c.6-4 3-6 6.500-6s5.900 2 6.500 6M16 4.500a3.500 3.500 0 010 6.300M18 14.500c2 .8 3.200 2.700 3.500 5.500",
  jobs: "M3 8h18v12H3zM9 8V4h6v4M3 13h18",
  teach: "M2 9l10-5 10 5-10 5zM6 11.500V17c3.500 2.500 8.500 2.500 12 0v-5.500M22 9v6",
  account: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c.7-4.500 3.500-7 8-7s7.300 2.500 8 7",
  place: "M12 21c-4.500-5-7-8.500-7-11.500a7 7 0 0114 0C19 12.500 16.500 16 12 21zM12 12a2.500 2.500 0 100-5 2.500 2.500 0 000 5z",
  time: "M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3.500 2",
  filter: "M4 6h16M7 12h10M10 18h4",
} as const;

export type IconName = keyof typeof PATHS;

export default function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
