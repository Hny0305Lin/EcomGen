import { ECOMMERCE_SKILL_RECIPES } from "@ecomgen/ecom-skill";

export function EcommerceRecipeBadges({ ids, className }: { ids?: readonly string[]; className?: string }) {
  const recipes = (ids ?? [])
    .map((id) => ECOMMERCE_SKILL_RECIPES.find((recipe) => recipe.id === id))
    .filter((recipe): recipe is (typeof ECOMMERCE_SKILL_RECIPES)[number] => Boolean(recipe));
  if (recipes.length === 0) return null;
  return (
    <span className={className} aria-label="使用的电商视觉配方">
      <span>配方</span>
      {recipes.map((recipe) => <span key={recipe.id}>{recipe.name}</span>)}
    </span>
  );
}
