using System;

namespace Aegis
{
    /// <summary>An error that maps directly to an HTTP status code and a stable error code.</summary>
    public sealed class ApiException : Exception
    {
        public int StatusCode { get; }
        public string ErrorCode { get; }

        public ApiException(int statusCode, string errorCode, string message)
            : base(message)
        {
            StatusCode = statusCode;
            ErrorCode = errorCode;
        }

        public static ApiException BadRequest(string message)
        {
            return new ApiException(400, "bad_request", message);
        }

        public static ApiException NotFound(string message)
        {
            return new ApiException(404, "not_found", message);
        }

        public static ApiException MethodNotAllowed(string message)
        {
            return new ApiException(405, "method_not_allowed", message);
        }
    }
}
