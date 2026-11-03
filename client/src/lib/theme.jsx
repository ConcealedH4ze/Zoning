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
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false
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
