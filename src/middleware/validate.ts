import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodType } from "zod";

export interface RequestSchemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

// Accepts either one body schema — validate(createAppointmentSchema)
// or per-part schemas — validate({ body, params, query }).
export function validate(schemas: RequestSchemas | ZodType) {
  const parts: RequestSchemas =
    typeof (schemas as ZodType).parseAsync === "function"
      ? { body: schemas as ZodType }
      : (schemas as RequestSchemas);

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (parts.body) {
        req.body = await parts.body.parseAsync(req.body ?? {});
      }

      if (parts.params) {
        req.params = (await parts.params.parseAsync(req.params ?? {})) as typeof req.params;
      }

      if (parts.query) {
        const parsedQuery = await parts.query.parseAsync(req.query ?? {});
        // Express parses req.query on access, so shadow it with the parsed value.
        Object.defineProperty(req, "query", {
          value: parsedQuery,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return res.status(422).json({
          message: "Validation failed",
          issues: error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        });
      }
      next(error);
    }
  };
}
