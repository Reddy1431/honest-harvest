import { useEffect, useState } from 'react'
import type { Category } from '../lib/categories.ts'

export default function CategoryList() {
  const [categories, setCategories] = useState<Category[]>()
  const [problem, setProblem] = useState('')

  const load = async () => {
    setProblem('')
    setCategories(undefined)
    try {
      const response = await fetch('/api/categories')
      const body = await response.json()
      if (response.ok) setCategories(body)
      else setProblem(body.message)
    } catch {
      setProblem('No connection. Check your internet and try again.')
    }
  }
  useEffect(() => { void load() }, [])

  if (problem) {
    return (
      <div role="alert">
        <p>{problem}</p>
        <button type="button" onClick={load}>Try again</button>
      </div>
    )
  }
  if (!categories) return <p role="status">Loading categories…</p>
  if (!categories.length) return <p>No categories yet.</p>
  return (
    <>
      <p>{categories.length} categories, read from the database.</p>
      <ul className="categories">
        {categories.map(({ id, name, we_buy }) => (
          <li key={id}>
            <strong>{name}</strong>
            <span>{we_buy}</span>
          </li>
        ))}
      </ul>
    </>
  )
}
