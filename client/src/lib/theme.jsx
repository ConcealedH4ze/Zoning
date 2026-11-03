import { createContext, useContext, useEffect, useState } from 'react'

const ThemeContext = createContext({ dark: false, toggle: () => {} })

function initialTheme() {
  try {
    const saved = localStorage.getItem('laoag-theme')
    if (saved === 'dark') return true
    if (saved === 'light') return false
  } catch {
    /* storage can be unavailable in locked-down browsers */
  }
  // Light is the default regardless of the operating system setting: the warm
  // light palette reads better on older office monitors and under bright
  // fluorescent lighting. Dark mode stays one click away in Appearance.
  return false
}

export function ThemeProvider({ children }) {
  const [dark, setDark] = useState(initialTheme)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    try {
      localStorage.setItem('laoag-theme', dark ? 'dark' : 'light')
    } catch {
      /* ignore */
    }
  }, [dark])

  return (
    <ThemeContext.Provider value={{ dark, toggle: () => setDark((value) => !value) }}>
      {children}
    </ThemeContext.Provider>
  )
}

export const useTheme = () => useContext(ThemeContext)
