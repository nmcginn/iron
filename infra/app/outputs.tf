output "api_endpoint" {
  description = "The HTTP API's own URL. CloudFront fronts it at /api/* once hosting exists (M10)."
  value       = aws_apigatewayv2_api.api.api_endpoint
}

output "table_name" {
  value = aws_dynamodb_table.tetsu.name
}
