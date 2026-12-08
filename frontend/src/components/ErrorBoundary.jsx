import React from "react";
import "./ErrorBoundary.css";

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    if (import.meta.env.DEV) {
      console.error("ErrorBoundary caught rendering error:", error, errorInfo);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false });
    if (typeof this.props.onReset === "function") {
      this.props.onReset();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-boundary-page" role="alert">
          <div className="error-boundary-card">
            <div className="error-boundary-icon" aria-hidden="true">
              ⚠️
            </div>
            <h1>Something went wrong</h1>
            <p>
              An unexpected error occurred while rendering this page. Your data is safe.
            </p>
            <div className="error-boundary-actions">
              <button
                type="button"
                className="error-boundary-retry"
                onClick={this.handleRetry}
              >
                Try Again
              </button>
              <button
                type="button"
                className="error-boundary-home"
                onClick={() => {
                  this.setState({ hasError: false });
                  window.location.assign("/dashboard");
                }}
              >
                Go to Dashboard
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
