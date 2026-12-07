class DomainError(Exception):
    """Fachlicher Fehler, der als HTTP-Antwort zurückgegeben wird."""

    def __init__(self, message: str, status_code: int = 409, code: str = "conflict", details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.details = details or {}


class NotFound(DomainError):
    def __init__(self, message: str = "Nicht gefunden"):
        super().__init__(message, status_code=404, code="not_found")
