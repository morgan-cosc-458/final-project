// Human-readable labels for the stable IDs in catalog.mjs. Shared by every page.
import { pickupAreas } from './catalog.mjs';

export const categoryLabels = {
  textbooks: 'Textbooks',
  electronics: 'Electronics',
  'dorm-furniture': 'Dorm furniture',
  supplies: 'School supplies',
  clothing: 'Clothing',
  other: 'Other'
};

export const conditionLabels = {
  new: 'New',
  'like-new': 'Like new',
  good: 'Good',
  fair: 'Fair'
};

export const termLabels = { fall: 'Fall', spring: 'Spring', summer: 'Summer' };

export const typeLabels = { sale: 'For sale', trade: 'Trade', free: 'Free' };

export const pickupLabels = pickupAreas;

export const label = (map, id) => map[id] ?? id ?? '';
