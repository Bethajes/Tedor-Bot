/** The Tedor mark, redrawn as a vector from the original artwork. */

const MARK_BLUE =
  "M189.6 181.3H400.5C354.5 211.5 313.8 243 288.5 296.2L340.3 264.4L350.9 307.3L331.1 302.2C307.8 378.9 314.9 456 358.8 493C315 491 276.5 453 276.5 403V259C276.5 255.5 274.5 253.3 271 253.3H219C200 253.3 189.6 241 189.6 224Z";
const MARK_ORANGE =
  "M472.4 158.5H430.1L443.9 170.1C397.9 193.3 351.3 223 321.6 264.6L347.7 252.5L363.7 321.8L338.3 313.2C324.3 378.5 321.6 459.8 383.5 496V335C383.5 277 406.9 224.7 457.6 184.2L472.4 198.5Z";

export default function Logo({ className = "h-9" }: { className?: string }) {
  return (
    <svg viewBox="185 154 292 346" className={className} aria-hidden="true">
      <path fill="#1498e3" d={MARK_BLUE} />
      <path fill="#fa7603" d={MARK_ORANGE} />
    </svg>
  );
}
