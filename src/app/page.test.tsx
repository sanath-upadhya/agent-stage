import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import Home from './page';

describe('Home page', () => {
  it('renders the agent-stage heading and health link', () => {
    render(<Home />);

    expect(
      screen.getByRole('heading', { name: 'agent-stage' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '/api/health' })).toHaveAttribute(
      'href',
      '/api/health',
    );
  });
});
