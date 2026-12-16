/**
 * Keeps the Build Assistant reachable when a deep link names a chat that no
 * longer exists (tasks-002 task-8). Pattern: decorator around the existing
 * resolvers; a failed read would otherwise cancel the navigation and leave an
 * empty page. The view then picks Bob's chat itself.
 */
import {ResolveFn} from "@angular/router";
import {catchError, isObservable, of} from "rxjs";

/** Input: a resolver. Output: the same resolver, answering undefined on error. */
export function tolerant<T>(resolver: ResolveFn<T>): ResolveFn<unknown> {
    return (route, state) => {
        const result = resolver(route, state);
        return isObservable(result)
            ? result.pipe(catchError(() => of(undefined)))
            : result;
    };
}
