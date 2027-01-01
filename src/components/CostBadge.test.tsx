import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CostBadge } from './CostBadge';

afterEach(() => {
  cleanup();
});

describe('CostBadge', () => {
  it('renders formatted spend/budget and optional provider label', () => {
    render(
      <CostBadge
        spentUsd={0.14}
        budgetUsd={0.4}
        providerLabel="gemini-helium"
      />,
    );

    expect(screen.getByText('$0.14 / $0.40')).toBeInTheDocument();
    expect(screen.getByText('gemini-helium')).toBeInTheDocument();
    expect(screen.getByTestId('cost-badge-bar')).toHaveAttribute(
      'data-warning',
      'false',
    );
    expect(screen.getByTestId('cost-badge-bar')).toHaveStyle({ width: '35%' });
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('switches to ember warning state when near the budget cap', () => {
    render(<CostBadge spentUsd={0.34} budgetUsd={0.4} />);

    const bar = screen.getByTestId('cost-badge-bar');
    expect(bar).toHaveAttribute('data-warning', 'true');
    expect(bar).toHaveStyle({ width: '85%' });
  });

  it('renders as an interactive button when onClick is supplied', () => {
    const onClick = vi.fn();
    render(
      <CostBadge
        spentUsd={0.05}
        budgetUsd={0.4}
        providerLabel="MockBrain"
        onClick={onClick}
      />,
    );

    const button = screen.getByRole('button', { name: /\$0\.05 \/ \$0\.40/i });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
