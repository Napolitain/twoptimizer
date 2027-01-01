/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { Catalog } from '../../src/lib/types';
import rome2 from '../../src/maps/rome2.json';
import attila from '../../src/maps/attila.json';

const { games } = JSON.parse(readFileSync('public/data/index.json', 'utf8')) as {
    games: Catalog[];
};

for (const [game, shapes] of Object.entries({ rome2, attila })) {
    test(game + ' outlines preserve every campaign border and omit reference layouts', () => {
        const catalog = games.find((c) => c.id === game);
        if (!catalog) throw Error('Missing campaign');
        const provinces = new Set(Object.values(catalog.regions).map((region) => region.province));
        expect(new Set(Object.keys(shapes))).toEqual(provinces);

        // A shared segment is traversed in opposite directions by the neighboring provinces.
        const edges = new Map<string, string>();
        const borders = new Set<string>();
        for (const [id, shape] of Object.entries(shapes)) {
            for (const ring of shape.path.slice(1, -1).split('ZM')) {
                const points = ring.split(' ');
                expect(new Set(points).size).toBeGreaterThanOrEqual(3);
                let from = points.at(-1);
                for (const to of points) {
                    const neighbor = edges.get(to + ' ' + String(from));
                    if (neighbor) borders.add([id, neighbor].sort().join(' '));
                    edges.set(String(from) + ' ' + to, id);
                    from = to;
                }
            }
        }
        expect(borders).toEqual(new Set(catalog.borders.map((pair) => [...pair].sort().join(' '))));
    });
}
