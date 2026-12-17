export function BloodDropLogo({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M20 3C20 3 7 16.4 7 25.2C7 32.27 12.82 37 20 37C27.18 37 33 32.27 33 25.2C33 16.4 20 3 20 3Z"
        fill="#9F1239"
      />
      <path
        d="M11.5 25.5H15.5L17.8 20.5L21 29.5L23.5 23.5L25.2 25.5H28.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
