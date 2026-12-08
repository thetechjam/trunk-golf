// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import * as storage from '../../storage';
import { useCourse } from './useCourse';

describe('useCourse', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('calls listCourses lazily once on mount and memoizes derived across unrelated re-renders', () => {
    const listSpy = vi.spyOn(storage, 'listCourses');
    const snapshots: ReturnType<typeof useCourse>['derived'][] = [];

    function Harness({ tick: _tick }: { tick: number }) {
      const value = useCourse({ openRow: () => {}, setError: () => {} });
      snapshots.push(value.derived);
      return null;
    }

    const { rerender } = render(<Harness tick={0} />);
    rerender(<Harness tick={1} />);
    rerender(<Harness tick={2} />);

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(snapshots[1]).toBe(snapshots[0]);
    expect(snapshots[2]).toBe(snapshots[0]);
  });

  it('recomputes derived when courseState changes', () => {
    let current!: ReturnType<typeof useCourse>;
    function Harness() {
      current = useCourse({ openRow: () => {}, setError: () => {} });
      return null;
    }

    render(<Harness />);
    const first = current.derived;
    act(() => {
      current.dispatch({ type: 'slope', value: 130 });
      current.dispatch({ type: 'rating', value: 72.5 });
    });
    expect(current.derived).not.toBe(first);
    expect(current.derived.rated).toBe(true);
    expect(current.derived.derivedHandicap(10)).toBe(12);
  });
});
