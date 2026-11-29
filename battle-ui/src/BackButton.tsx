import './back-button.css'

export default function BackButton({
  onClick, className = '', label = '返回',
}: { onClick: () => void; className?: string; label?: string }) {
  return (
    <button className={'back-btn ' + className} onClick={onClick} aria-label={label}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M15 5 L8 12 L15 19" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  )
}
