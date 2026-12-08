import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import '@fontsource/plus-jakarta-sans/latin-800.css' // fonte da marca hospedada no próprio site (sem Google Fonts)
import './index.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
