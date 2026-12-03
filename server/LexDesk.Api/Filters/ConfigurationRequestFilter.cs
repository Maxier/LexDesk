using LexDesk.Common;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace LexDesk.Api.Filters;

internal sealed class ConfigurationRequestFilter(IAntiforgery antiforgery) : IAsyncActionFilter
{
    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var http = context.HttpContext;
        if (!HttpMethods.IsGet(http.Request.Method) && !await antiforgery.IsRequestValidAsync(http))
        {
            context.Result = new BadRequestObjectResult(new { message = "页面凭据失效，请刷新。" });
            return;
        }

        var executed = await next();
        if (executed.Exception is not ApplicationFault fault) return;

        var status = fault.Kind switch
        {
            FaultKind.InvalidInput => StatusCodes.Status400BadRequest,
            FaultKind.Forbidden => StatusCodes.Status403Forbidden,
            FaultKind.NotFound => StatusCodes.Status404NotFound,
            FaultKind.Unavailable => StatusCodes.Status503ServiceUnavailable,
            FaultKind.Conflict => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status500InternalServerError
        };
        executed.Result = new ObjectResult(new { message = fault.Message }) { StatusCode = status };
        executed.ExceptionHandled = true;
    }
}
