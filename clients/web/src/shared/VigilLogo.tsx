/* The Nightshift mark: a crescent moon in currentColor (recolors with the theme)
   plus one small gold dot inside the curve. The dot is the human sign-off, so it
   uses --fair (gold = a human must act). Component names are kept from the
   Vigil era so existing imports keep working. */
import type { CSSProperties } from 'react'

/** crescent moon, 24x24 box */
const MOON = 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z'
const GOLD = 'var(--fair, #F2C14E)'

interface LogoProps {
  className?: string
  style?: CSSProperties
}

export function VigilMark({ className, style }: LogoProps) {
  return (
    <svg
      className={className}
      style={style}
      viewBox="0 0 24 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path d={MOON} />
      <circle cx="16.4" cy="7.6" r="1.6" fill={GOLD} />
    </svg>
  )
}

export function VigilLogo({ className, style }: LogoProps) {
  return (
    <svg
      className={className}
      style={style}
      viewBox="0 0 122 24"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Nightshift"
    >
      <path d={MOON} />
      <circle cx="16.4" cy="7.6" r="1.6" fill={GOLD} />
      <text
        x="30"
        y="17.4"
        fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
        fontSize="17"
        fontWeight="600"
        letterSpacing="-0.2"
      >
        Nightshift
      </text>
    </svg>
  )
}
