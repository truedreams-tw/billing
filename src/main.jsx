import React from 'react'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './cz.css'
import './app.css'
import './newcase.css'
import './theme.css'
import App from './App.jsx'
const root = document.getElementById('root')
root.dataset.ok = '1'
createRoot(root).render(<App />)
