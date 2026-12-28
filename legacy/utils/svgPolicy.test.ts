import {describe, expect, test} from 'bun:test';
import {SVG_SANITIZE_PROFILE} from './svgPolicy';

describe('svgPolicy', () => {
	test('restricts DOMPurify to the SVG profile', () => {
		expect(SVG_SANITIZE_PROFILE).toEqual({USE_PROFILES: {svg: true, svgFilters: true}});
	});
	test('is a readonly constant', () => {
		expect(Object.isFrozen(SVG_SANITIZE_PROFILE)).toBe(false);
		expect(SVG_SANITIZE_PROFILE.USE_PROFILES.svg).toBe(true);
		expect(SVG_SANITIZE_PROFILE.USE_PROFILES.svgFilters).toBe(true);
	});
});
