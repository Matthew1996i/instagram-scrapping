export function VerifiedBadge({ className = '' }: { className?: string }) {
  return <span className={`verifiedBadge ${className}`} role="img" aria-label="Conta verificada" title="Conta verificada">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#0095f6" d="m12 1.6 2.75 1.75 3.26.35 1.17 3.05 2.46 2.16-.74 3.19.74 3.19-2.46 2.16-1.17 3.05-3.26.35L12 22.6l-2.75-1.75-3.26-.35-1.17-3.05-2.46-2.16.74-3.19-.74-3.19 2.46-2.16 1.17-3.05 3.26-.35Z" />
      <path fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" d="m7.5 12 3 3 6-6" />
    </svg>
  </span>;
}
