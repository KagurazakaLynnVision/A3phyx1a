interface BrandIconProps {
  className?: string;
}

export function BrandIcon({ className = 'h-9 w-9' }: BrandIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      fill="none"
      className={className}
      aria-label="ApexStudio icon"
    >
      <rect x="6" y="6" width="244" height="244" rx="56" fill="#0B0B0D" />
      <rect x="7" y="7" width="242" height="242" rx="55" stroke="rgba(255,255,255,0.16)" strokeWidth="2" />
      <path
        d="M128 38L212 198L177 208L165 186L179 186L128 84L77 186L91 186L79 208L44 198L128 38Z"
        fill="#FFFFFF"
      />
      <path
        d="M113 139C113 129.5 119.8 123.5 128.5 123.5C137 123.5 143 129 143 136.5C143 142.8 139 146.8 133.5 150C129.8 152.2 128 154.5 128 159.5V163"
        stroke="#FFFFFF"
        strokeWidth="10.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="128" cy="181" r="6.5" fill="#FFFFFF" />
    </svg>
  );
}
