import { Component, type ReactNode } from 'react'

/** Keeps one broken view from blanking the whole command center. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error?: Error }> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    console.error(error)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="page" role="alert">
        <h2 className="h2">{this.props.label ?? 'This page'} hit a problem</h2>
        <p className="muted">{this.state.error.message}</p>
        <button className="btn" onClick={() => this.setState({ error: undefined })}>Try again</button>
      </div>
    )
  }
}
