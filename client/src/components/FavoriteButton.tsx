import { useFavorites } from "@/contexts/FavoritesContext";
import { Button } from "@/components/ui/button";
import { Star } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface FavoriteButtonProps {
  id: string;
  name: string;
}

export function FavoriteButton({ id, name }: FavoriteButtonProps) {
  const { isFavorite, toggleFavorite } = useFavorites();
  const favorited = isFavorite(id);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(id);
          }}
          className="h-8 w-8"
          data-testid={`button-favorite-${id}`}
        >
          <Star
            className={`h-4 w-4 ${favorited ? "fill-yellow-500 text-yellow-500" : "text-muted-foreground"}`}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        <p>{favorited ? `Remove ${name} from favorites` : `Add ${name} to favorites`}</p>
      </TooltipContent>
    </Tooltip>
  );
}
