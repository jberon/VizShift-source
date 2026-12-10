import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FavoriteButton } from './FavoriteButton';

const mockToggleFavorite = vi.fn();
let mockIsFavorite = false;

vi.mock('@/contexts/FavoritesContext', () => ({
  useFavorites: () => ({
    isFavorite: () => mockIsFavorite,
    toggleFavorite: mockToggleFavorite,
  }),
}));

vi.mock('lucide-react', () => ({
  Star: (props: any) => <div data-testid="star-icon" {...props} />,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div data-testid="tooltip-content">{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('FavoriteButton', () => {
  it('renders without crashing', () => {
    render(<FavoriteButton id="test-1" name="Test Item" />);
    expect(screen.getByTestId('button-favorite-test-1')).toBeInTheDocument();
  });

  it('calls toggleFavorite on click', () => {
    render(<FavoriteButton id="test-1" name="Test Item" />);
    fireEvent.click(screen.getByTestId('button-favorite-test-1'));
    expect(mockToggleFavorite).toHaveBeenCalledWith('test-1');
  });

  it('shows add to favorites tooltip when not favorited', () => {
    mockIsFavorite = false;
    render(<FavoriteButton id="test-1" name="Test Item" />);
    expect(screen.getByText('Add Test Item to favorites')).toBeInTheDocument();
  });

  it('shows remove from favorites tooltip when favorited', () => {
    mockIsFavorite = true;
    render(<FavoriteButton id="test-1" name="Test Item" />);
    expect(screen.getByText('Remove Test Item from favorites')).toBeInTheDocument();
  });
});
